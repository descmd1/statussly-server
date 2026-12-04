import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DateTime } from 'luxon';
import { PrismaService } from '../common/prisma.service';
import { APP_URL } from '../config';
import { MailService } from '../mail/mail.service';
import { reminderEmail, ReminderItem } from '../mail/templates';
import { PushService } from '../push/push.service';
import { addDays, todayIn } from '../schedule/engine';
import { ScheduleService } from '../schedule/schedule.service';

/** Opens the app on Today for that business, scrolled to and highlighting the post. */
const postLink = (businessId: string, logId: string) =>
  `${APP_URL}/?b=${encodeURIComponent(businessId)}&focus=${encodeURIComponent(logId)}`;

const TICK_MS = 60_000;
/** Only remind for posts that became due recently, so a restart doesn't email a backlog. */
const WINDOW_MS = 30 * 60_000;
const KEEP_SENT_DAYS = 14;

const PLATFORM_NAMES: Record<string, string> = {
  whatsapp: 'WhatsApp',
  whatsapp_business: 'WhatsApp Business',
  instagram: 'Instagram',
  facebook: 'Facebook',
  tiktok: 'TikTok',
  snapchat: 'Snapchat',
};

/** Posts without a campaign are titled just "Post"; use the start of the caption instead. */
function reminderTitle(o: { source: string; title: string; caption: string }): string {
  if (o.source !== 'post' || o.title !== 'Post') return o.title;
  const line = o.caption.trim().split('\n')[0];
  return line ? (line.length > 50 ? line.slice(0, 49) + '…' : line) : 'Post';
}

/**
 * Emails users when scheduled posts become due. Runs every minute; each due
 * occurrence is reminded at most once, and all of a user's due posts go in one email.
 */
@Injectable()
export class ReminderService implements OnModuleInit, OnModuleDestroy {
  private log = new Logger('Reminders');
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private prisma: PrismaService,
    private schedule: ScheduleService,
    private mail: MailService,
    private push: PushService,
  ) {}

  onModuleInit() {
    if (process.env.REMINDERS_DISABLED === 'true') return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** One pass: find newly due posts and remind their owners by email and/or push. Returns the number of users reminded. */
  async tick(now = new Date()): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let sent = 0;
    try {
      const nowIso = now.toISOString();
      const fromIso = new Date(now.getTime() - WINDOW_MS).toISOString();
      const users = await this.prisma.user.findMany({
        // Only subscribers (unpaid users can't open the app to post), with email reminders or a device for push.
        where: {
          proUntil: { gt: now },
          businesses: { some: {} },
          OR: [{ remindersEnabled: true }, { pushSubscriptions: { some: {} } }],
        },
        select: { id: true, email: true, remindersEnabled: true, businesses: true, _count: { select: { pushSubscriptions: true } } },
      });

      for (const user of users) {
        try {
          const due: { logId: string; item: ReminderItem }[] = [];
          for (const b of user.businesses) {
            const today = todayIn(b.timezone, DateTime.fromJSDate(now));
            const occ = await this.schedule.occurrences(b, addDays(today, -1), addDays(today, 1));
            for (const o of occ) {
              if (o.log || o.at > nowIso || o.at <= fromIso) continue;
              due.push({
                logId: o.logId,
                item: {
                  business: b.name,
                  title: reminderTitle(o),
                  where: o.platform ? `${PLATFORM_NAMES[o.platform] ?? o.platform}${o.handle ? ` · ${o.handle}` : ''}` : 'Any account',
                  time: o.time,
                  link: postLink(b.id, o.logId),
                },
              });
            }
          }
          if (!due.length) continue;

          const already = await this.prisma.reminderSent.findMany({ where: { id: { in: due.map((d) => d.logId) } }, select: { id: true } });
          const skip = new Set(already.map((r) => r.id));
          const fresh = due.filter((d) => !skip.has(d.logId));
          if (!fresh.length) continue;

          fresh.sort((a, b) => a.item.time.localeCompare(b.item.time));
          const items = fresh.map((f) => f.item);
          let delivered = false;
          if (user.remindersEnabled) {
            try {
              await this.mail.send(user.email, reminderEmail(items));
              delivered = true;
            } catch (err) {
              this.log.error(`Reminder email to user ${user.id} failed: ${(err as Error).message}`);
            }
          }
          if (user._count.pushSubscriptions > 0) {
            const first = items[0];
            const n = items.length;
            const pushed = await this.push.send(user.id, {
              title: n === 1 ? `Time to post: ${first.title}` : `${n} posts are ready to post`,
              body: n === 1 ? `${first.where} · tap to share it now` : items.map((i) => i.title).join(' · ').slice(0, 140),
              url: first.link,
              tag: 'statusly-reminder',
            });
            if (pushed > 0) delivered = true;
          }
          // Not delivered anywhere: leave unmarked so the next pass retries (while still within the window).
          if (!delivered) continue;
          await this.prisma.$transaction(fresh.map((f) => this.prisma.reminderSent.create({ data: { id: f.logId } })));
          sent++;
        } catch (err) {
          this.log.error(`Reminder for user ${user.id} failed: ${(err as Error).message}`);
        }
      }

      await this.prisma.reminderSent.deleteMany({ where: { sentAt: { lt: new Date(now.getTime() - KEEP_SENT_DAYS * 86_400_000) } } });
    } catch (err) {
      this.log.error(`Reminder pass failed: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
    return sent;
  }
}
