import { Injectable, Logger } from '@nestjs/common';
import * as webpush from 'web-push';
import { PrismaService } from '../common/prisma.service';
import { VAPID } from '../config';

export interface PushPayload {
  title: string;
  body: string;
  /** Page to open when the notification is tapped. */
  url: string;
  /** Notifications with the same tag replace each other instead of stacking. */
  tag?: string;
}

/** Sends web push notifications to every device a user has turned them on for. */
@Injectable()
export class PushService {
  private log = new Logger('Push');
  readonly configured = !!(VAPID.publicKey && VAPID.privateKey);

  constructor(private prisma: PrismaService) {
    if (this.configured) webpush.setVapidDetails(VAPID.subject, VAPID.publicKey, VAPID.privateKey);
    else this.log.warn('VAPID_PUBLIC_KEY or VAPID_PRIVATE_KEY is not set; push notifications are off');
  }

  get publicKey(): string | null {
    return this.configured ? VAPID.publicKey : null;
  }

  async subscribe(userId: string, sub: { endpoint: string; keys: { p256dh: string; auth: string } }) {
    // An endpoint belongs to one browser; if another account used it before, it moves to this one.
    await this.prisma.pushSubscription.upsert({
      where: { endpoint: sub.endpoint },
      create: { userId, endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth },
      update: { userId, p256dh: sub.keys.p256dh, auth: sub.keys.auth },
    });
  }

  async unsubscribe(userId: string, endpoint: string) {
    await this.prisma.pushSubscription.deleteMany({ where: { userId, endpoint } });
  }

  /** Sends to all of the user's devices. Returns how many accepted it; dead subscriptions are removed. */
  async send(userId: string, payload: PushPayload): Promise<number> {
    if (!this.configured) return 0;
    const subs = await this.prisma.pushSubscription.findMany({ where: { userId } });
    const body = JSON.stringify(payload);
    let delivered = 0;
    await Promise.all(
      subs.map(async (s) => {
        try {
          await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, { TTL: 60 * 60, urgency: 'high' });
          delivered++;
        } catch (err) {
          const status = (err as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) {
            // The browser unsubscribed or the app was uninstalled.
            await this.prisma.pushSubscription.delete({ where: { id: s.id } }).catch(() => undefined);
          } else {
            this.log.warn(`Push to ${new URL(s.endpoint).host} failed: ${status ?? ''} ${(err as Error).message}`);
          }
        }
      }),
    );
    return delivered;
  }
}
