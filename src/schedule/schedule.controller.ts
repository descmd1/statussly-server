import { Controller, Get, Query } from '@nestjs/common';
import type { Business } from '@prisma/client';
import { DateTime } from 'luxon';
import { Biz } from '../common/auth';
import { rangeSchema, ZodPipe } from '../common/validation';
import { addDays, todayIn } from './engine';
import { ScheduleService } from './schedule.service';

@Controller('businesses/:bid')
export class ScheduleController {
  constructor(private schedule: ScheduleService) {}

  /** FR-7 Calendar: every occurrence in a date range, once per target account. */
  @Get('occurrences')
  async occurrences(@Biz() b: Business, @Query(new ZodPipe(rangeSchema)) q: { from: string; to: string }) {
    return this.schedule.occurrences(b, q.from, q.to);
  }

  /** FR-8 Today: ready to post (due or overdue, last 7 days), coming up (next 7 days), posted today. */
  @Get('today')
  async today(@Biz() b: Business) {
    const now = DateTime.now();
    const today = todayIn(b.timezone, now);
    const nowIso = now.toUTC().toISO()!;
    const weekIso = now.plus({ days: 7 }).toUTC().toISO()!;
    const occ = await this.schedule.occurrences(b, addDays(today, -7), addDays(today, 8));
    return {
      today,
      now: nowIso,
      timezone: b.timezone,
      ready: occ.filter((o) => !o.log && o.at <= nowIso),
      upcoming: occ.filter((o) => !o.log && o.at > nowIso && o.at <= weekIso),
      posted: occ.filter((o) => o.log && o.date === today),
    };
  }
}
