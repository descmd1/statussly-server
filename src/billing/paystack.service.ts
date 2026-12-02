import { BadRequestException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'crypto';
import { PAYSTACK_SECRET_KEY, PRO_PLAN_NAME, PRO_PRICE_KOBO } from '../config';

export interface PaystackCustomer {
  id: number;
  customer_code: string;
  email: string;
}

export interface PaystackTransaction {
  id: number;
  status: string; // success | failed | abandoned | ...
  reference: string;
  amount: number; // kobo
  currency: string;
  paid_at: string | null;
  metadata: { userId?: string; purpose?: string } | string | null;
  customer: PaystackCustomer;
  plan?: string | { plan_code?: string } | null;
}

export interface PaystackSubscription {
  subscription_code: string;
  email_token: string;
  status: string; // active | non-renewing | attention | cancelled | complete
  next_payment_date: string | null;
  createdAt?: string;
  plan?: { plan_code?: string } | number | null;
}

/** Thin client for the Paystack REST API. */
@Injectable()
export class PaystackService {
  private log = new Logger('Paystack');
  private planCodePromise: Promise<string> | null = null;

  get configured() {
    return !!PAYSTACK_SECRET_KEY;
  }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    if (!this.configured) throw new ServiceUnavailableException('Payments are not configured');
    const send = () =>
      fetch('https://api.paystack.co' + path, {
        method,
        headers: { Authorization: `Bearer ${PAYSTACK_SECRET_KEY}`, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    let res: Response;
    try {
      // GETs are safe to repeat, so retry once after a network blip.
      res = await send().catch((err) => (method === 'GET' ? new Promise<Response>((r) => setTimeout(() => r(send()), 500)) : Promise.reject(err)));
    } catch (err) {
      this.log.error(`${method} ${path} failed: ${(err as Error).message}`);
      throw new ServiceUnavailableException('Could not reach the payment provider. Please try again.');
    }
    const json = (await res.json().catch(() => null)) as { status?: boolean; message?: string; data?: T } | null;
    if (!res.ok || !json?.status) {
      this.log.error(`${method} ${path} -> ${res.status}: ${json?.message ?? 'no body'}`);
      const message = json?.message ?? 'The payment provider returned an error.';
      // 4xx: the request was wrong (e.g. unknown reference). 401/5xx: our setup or Paystack is at fault.
      if (res.status >= 400 && res.status < 500 && res.status !== 401) throw new BadRequestException(message);
      throw new ServiceUnavailableException(message);
    }
    return json.data as T;
  }

  /** Code of the monthly Pro plan on Paystack, creating the plan on first use. */
  planCode(): Promise<string> {
    this.planCodePromise ??= (async () => {
      const plans = await this.call<{ plan_code: string; name: string; amount: number; interval: string; currency: string; is_deleted?: boolean }[]>(
        'GET',
        `/plan?perPage=100&amount=${PRO_PRICE_KOBO}&interval=monthly`,
      );
      const found = plans.find((p) => p.name === PRO_PLAN_NAME && p.amount === PRO_PRICE_KOBO && p.interval === 'monthly' && p.currency === 'NGN' && !p.is_deleted);
      if (found) return found.plan_code;
      const created = await this.call<{ plan_code: string }>('POST', '/plan', {
        name: PRO_PLAN_NAME,
        amount: PRO_PRICE_KOBO,
        interval: 'monthly',
        currency: 'NGN',
        description: 'Unlimited businesses and uploads',
      });
      this.log.log(`Created Paystack plan ${created.plan_code}`);
      return created.plan_code;
    })().catch((err) => {
      this.planCodePromise = null; // retry next time
      throw err;
    });
    return this.planCodePromise;
  }

  async initializeSubscription(p: { email: string; userId: string; callbackUrl: string }) {
    const plan = await this.planCode();
    return this.call<{ authorization_url: string; reference: string }>('POST', '/transaction/initialize', {
      email: p.email,
      amount: PRO_PRICE_KOBO,
      plan,
      callback_url: p.callbackUrl,
      metadata: { userId: p.userId, purpose: 'statusly_pro' },
    });
  }

  verifyTransaction(reference: string) {
    return this.call<PaystackTransaction>('GET', `/transaction/verify/${encodeURIComponent(reference)}`);
  }

  /** The customer's subscriptions, newest first. */
  async subscriptions(customerCode: string): Promise<PaystackSubscription[]> {
    const c = await this.call<{ subscriptions?: PaystackSubscription[] }>('GET', `/customer/${encodeURIComponent(customerCode)}`);
    return [...(c.subscriptions ?? [])].sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
  }

  async disableSubscription(code: string, token: string) {
    await this.call('POST', '/subscription/disable', { code, token });
  }

  /** Checks the x-paystack-signature header (HMAC-SHA512 of the raw body with the secret key). */
  validSignature(rawBody: Buffer | undefined, signature: string | undefined): boolean {
    if (!this.configured || !rawBody || !signature) return false;
    const expected = createHmac('sha512', PAYSTACK_SECRET_KEY).update(rawBody).digest('hex');
    const a = Buffer.from(expected);
    const b = Buffer.from(signature);
    return a.length === b.length && timingSafeEqual(a, b);
  }
}
