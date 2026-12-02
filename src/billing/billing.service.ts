import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma, type User } from '@prisma/client';
import { DateTime } from 'luxon';
import { PrismaService } from '../common/prisma.service';
import { APP_URL, FREE_LIMITS, PRO_PRICE_KOBO } from '../config';
import { MailService } from '../mail/mail.service';
import { receiptEmail } from '../mail/templates';
import { PaystackService, PaystackTransaction } from './paystack.service';

/** Days of Pro kept after a billing date, so a slightly late renewal doesn't lock anyone out. */
const GRACE_DAYS = 1;
const SYNC_THROTTLE_MS = 60_000;

export const isPro = (u: Pick<User, 'proUntil'>, now = new Date()) => !!u.proUntil && u.proUntil > now;

const later = (a: Date | null, b: Date) => (a && a > b ? a : b);

@Injectable()
export class BillingService {
  private log = new Logger('Billing');
  private lastSync = new Map<string, number>();

  constructor(
    private prisma: PrismaService,
    private paystack: PaystackService,
    private mail: MailService,
  ) {}

  private async user(userId: string) {
    const u = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!u) throw new NotFoundException();
    return u;
  }

  /**
   * The user, after catching up with Paystack when their Pro period has lapsed
   * but a subscription exists (a renewal we haven't heard about by webhook).
   */
  async current(userId: string): Promise<User> {
    const u = await this.user(userId);
    const lapsed = !isPro(u) && u.paystackCustomerCode && u.subscriptionStatus !== 'cancelled' && u.subscriptionStatus !== 'complete';
    const missingSub = isPro(u) && u.paystackCustomerCode && !u.subscriptionCode;
    if (lapsed || missingSub) return (await this.syncSubscription(u)) ?? u;
    return u;
  }

  async summary(userId: string) {
    const u = await this.current(userId);
    const [businesses, media] = await Promise.all([
      this.prisma.business.count({ where: { ownerId: userId } }),
      this.prisma.media.count({ where: { business: { ownerId: userId } } }),
    ]);
    const pro = isPro(u);
    return {
      plan: pro ? 'pro' : 'free',
      proUntil: u.proUntil,
      subscriptionStatus: u.subscriptionStatus,
      canCancel: pro && !!u.subscriptionCode && u.subscriptionStatus === 'active',
      priceKobo: PRO_PRICE_KOBO,
      limits: pro ? null : FREE_LIMITS,
      usage: { businesses, media },
      paymentsEnabled: this.paystack.configured,
    };
  }

  async assertCanAddBusiness(userId: string) {
    if (isPro(await this.current(userId))) return;
    const count = await this.prisma.business.count({ where: { ownerId: userId } });
    if (count >= FREE_LIMITS.businesses) {
      throw new ForbiddenException(`The free plan includes ${FREE_LIMITS.businesses} business. Upgrade to Pro in Plan & billing to add more.`);
    }
  }

  async assertCanAddMedia(userId: string, adding: number) {
    if (isPro(await this.current(userId))) return;
    const count = await this.prisma.media.count({ where: { business: { ownerId: userId } } });
    if (count + adding > FREE_LIMITS.media) {
      const left = Math.max(0, FREE_LIMITS.media - count);
      throw new ForbiddenException(
        `The free plan includes ${FREE_LIMITS.media} uploads and you have ${left} left. Upgrade to Pro in Plan & billing for unlimited uploads.`,
      );
    }
  }

  /** Starts a Paystack checkout for the Pro plan. Returns the page to send the user to. */
  async checkout(userId: string) {
    const u = await this.current(userId);
    if (isPro(u) && u.subscriptionStatus === 'active') throw new BadRequestException('You already have Pro');
    const tx = await this.paystack.initializeSubscription({ email: u.email, userId: u.id, callbackUrl: `${APP_URL}/billing` });
    return { url: tx.authorization_url, reference: tx.reference };
  }

  /** Called when Paystack redirects back with ?reference=. Confirms the payment belongs to this user. */
  async confirm(userId: string, reference: string) {
    const tx = await this.paystack.verifyTransaction(reference);
    if (tx.status !== 'success') throw new BadRequestException('This payment was not completed.');
    if (meta(tx).userId !== userId) throw new ForbiddenException('This payment belongs to a different account.');
    await this.recordCharge(userId, tx);
    return this.summary(userId);
  }

  async cancel(userId: string) {
    const u = await this.current(userId);
    if (!u.subscriptionCode || !u.subscriptionToken) throw new BadRequestException('There is no subscription to cancel.');
    await this.paystack.disableSubscription(u.subscriptionCode, u.subscriptionToken);
    await this.prisma.user.update({ where: { id: userId }, data: { subscriptionStatus: 'non-renewing' } });
    return this.summary(userId);
  }

  /** Handles a verified Paystack webhook event. */
  async handleEvent(event: string, data: Record<string, unknown>) {
    if (event === 'charge.success') {
      const tx = data as unknown as PaystackTransaction;
      const isProCharge = meta(tx).purpose === 'statusly_pro' || !!planCodeOf(tx.plan);
      if (!isProCharge) return;
      const u = await this.findUser(meta(tx).userId, tx.customer?.customer_code, tx.customer?.email);
      if (u) await this.recordCharge(u.id, tx);
      else this.log.warn(`charge.success ${tx.reference}: no matching user`);
      return;
    }
    if (event.startsWith('subscription.') || event.startsWith('invoice.')) {
      const customer = (data.customer ?? (data.subscription as Record<string, unknown> | undefined)?.customer) as
        | { customer_code?: string; email?: string }
        | undefined;
      const u = await this.findUser(undefined, customer?.customer_code, customer?.email);
      if (u) await this.syncSubscription(u, true);
    }
  }

  private async findUser(userId?: string, customerCode?: string, email?: string) {
    if (userId) {
      const u = await this.prisma.user.findUnique({ where: { id: userId } });
      if (u) return u;
    }
    if (customerCode) {
      const u = await this.prisma.user.findFirst({ where: { paystackCustomerCode: customerCode } });
      if (u) return u;
    }
    return email ? this.prisma.user.findUnique({ where: { email: email.toLowerCase() } }) : null;
  }

  /**
   * Records a successful charge once (reference is unique), extends Pro by a
   * month from the payment date, and emails a receipt. Safe to call repeatedly.
   */
  private async recordCharge(userId: string, tx: PaystackTransaction) {
    const paidAt = tx.paid_at ? new Date(tx.paid_at) : new Date();
    const periodEnd = DateTime.fromJSDate(paidAt).plus({ months: 1, days: GRACE_DAYS }).toJSDate();
    let created = false;
    try {
      await this.prisma.payment.create({ data: { userId, reference: tx.reference, amount: tx.amount, currency: tx.currency || 'NGN', paidAt } });
      created = true;
    } catch (err) {
      if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
    }
    const u = await this.user(userId);
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: {
        proUntil: later(u.proUntil, periodEnd),
        paystackCustomerCode: tx.customer?.customer_code ?? u.paystackCustomerCode,
      },
    });
    if (created) {
      this.mail.sendInBackground(updated.email, receiptEmail({ amountKobo: tx.amount, reference: tx.reference, paidAt, proUntil: updated.proUntil! }));
    }
    await this.syncSubscription(updated, true);
  }

  /** Pulls the user's latest subscription from Paystack. Returns the updated user, or null if nothing was fetched. */
  private async syncSubscription(u: User, force = false): Promise<User | null> {
    if (!u.paystackCustomerCode) return null;
    const last = this.lastSync.get(u.id) ?? 0;
    if (!force && Date.now() - last < SYNC_THROTTLE_MS) return null;
    this.lastSync.set(u.id, Date.now());
    try {
      const plan = await this.paystack.planCode();
      const subs = await this.paystack.subscriptions(u.paystackCustomerCode);
      const sub = subs.find((s) => planCodeOf(s.plan) === plan) ?? subs[0];
      if (!sub) return null;
      const next = sub.next_payment_date ? DateTime.fromISO(sub.next_payment_date).plus({ days: GRACE_DAYS }).toJSDate() : null;
      return await this.prisma.user.update({
        where: { id: u.id },
        data: {
          subscriptionCode: sub.subscription_code,
          subscriptionToken: sub.email_token,
          subscriptionStatus: sub.status,
          // An active subscription with a future billing date means renewals are being paid.
          ...(sub.status === 'active' && next && next > new Date() ? { proUntil: later(u.proUntil, next) } : {}),
        },
      });
    } catch (err) {
      this.log.warn(`Could not sync subscription for user ${u.id}: ${(err as Error).message}`);
      return null;
    }
  }
}

function meta(tx: PaystackTransaction): { userId?: string; purpose?: string } {
  if (!tx.metadata) return {};
  if (typeof tx.metadata === 'string') {
    try {
      return JSON.parse(tx.metadata);
    } catch {
      return {};
    }
  }
  return tx.metadata;
}

function planCodeOf(plan: unknown): string | undefined {
  if (typeof plan === 'string') return plan || undefined;
  if (plan && typeof plan === 'object' && 'plan_code' in plan) return (plan as { plan_code?: string }).plan_code;
  return undefined;
}
