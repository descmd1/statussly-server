import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DateTime } from 'luxon';
import { PrismaService } from '../common/prisma.service';
import { MailService } from '../mail/mail.service';
import { reminderEmail, ReminderItem } from '../mail/templates';
import { addDays, todayIn } from '../schedule/engine';
import { ScheduleService } from '../schedule/schedule.service';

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
  ) {}

  onModuleInit() {
    if (process.env.REMINDERS_DISABLED === 'true') return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** One pass: find newly due posts and email their owners. Returns the number of emails sent. */
  async tick(now = new Date()): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let sent = 0;
    try {
      const nowIso = now.toISOString();
      const fromIso = new Date(now.getTime() - WINDOW_MS).toISOString();
      const users = await this.prisma.user.findMany({
        // Only subscribers: unpaid users can't open the app to post anyway.
        where: { remindersEnabled: true, proUntil: { gt: now }, businesses: { some: {} } },
        select: { id: true, email: true, businesses: true },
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
          await this.mail.send(user.email, reminderEmail(fresh.map((f) => f.item)));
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
