import { Body, Controller, Delete, Get, NotFoundException, Param, Post, Put } from '@nestjs/common';
import type { Business } from '@prisma/client';
import { z } from 'zod';
import { Biz } from '../common/auth';
import { PrismaService } from '../common/prisma.service';
import { logOut, LogOut } from '../common/serialize';
import { markPostedSchema, resultsSchema, ZodPipe } from '../common/validation';
import { weekday } from '../schedule/engine';
import { ScheduleService } from '../schedule/schedule.service';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

interface Agg {
  posts: number;
  withResults: number;
  views: number;
  replies: number;
  orders: number;
}
const emptyAgg = (): Agg => ({ posts: 0, withResults: 0, views: 0, replies: 0, orders: 0 });
function add(a: Agg, l: LogOut) {
  a.posts++;
  if (l.views !== null || l.replies !== null || l.orders !== null) a.withResults++;
  a.views += l.views ?? 0;
  a.replies += l.replies ?? 0;
  a.orders += l.orders ?? 0;
}
const avgViews = (a: Agg) => (a.withResults ? Math.round(a.views / a.withResults) : 0);

/** FR-8 Mark posted and FR-10 Analytics */
@Controller('businesses/:bid')
export class LogsController {
  constructor(
    private prisma: PrismaService,
    private schedule: ScheduleService,
  ) {}

  /** Records one occurrence as posted. The server recomputes it so the log can't drift from the schedule. */
  @Post('logs')
  async markPosted(@Biz() b: Business, @Body(new ZodPipe(markPostedSchema)) body: { key: string; date: string }) {
    const occ = (await this.schedule.expand(b, body.date, body.date)).find((o) => o.key === body.key);
    if (!occ) throw new NotFoundException('That scheduled item no longer exists');
    const data = {
      businessId: b.id,
      ref: occ.ref,
      source: occ.source,
      account: occ.accountId,
      platform: occ.platform,
      mediaIds: JSON.stringify(occ.mediaIds),
      caption: occ.caption,
      campaign: occ.campaign,
      date: occ.date,
      time: occ.time,
    };
    const log = await this.prisma.log.upsert({ where: { id: occ.logId }, create: { id: occ.logId, ...data }, update: {} });
    return logOut(log);
  }

  @Put('logs/:id')
  async results(@Biz() b: Business, @Param('id') id: string, @Body(new ZodPipe(resultsSchema)) body: z.infer<typeof resultsSchema>) {
    await this.find(b, id);
    return logOut(await this.prisma.log.update({ where: { id }, data: body }));
  }

  /** Undo "Mark posted". */
  @Delete('logs/:id')
  async remove(@Biz() b: Business, @Param('id') id: string) {
    await this.find(b, id);
    await this.prisma.log.delete({ where: { id } });
    return { ok: true };
  }

  @Get('logs')
  async list(@Biz() b: Business) {
    const rows = await this.prisma.log.findMany({ where: { businessId: b.id }, orderBy: { postedAt: 'desc' }, take: 500 });
    return rows.map(logOut);
  }

  @Get('analytics')
  async analytics(@Biz() b: Business) {
    const logs = (await this.prisma.log.findMany({ where: { businessId: b.id } })).map(logOut);
    const totals = emptyAgg();
    const campaigns = new Map<string, Agg>();
    const platforms = new Map<string, Agg>();
    const weekdays = WEEKDAYS.map(emptyAgg);
    for (const l of logs) {
      add(totals, l);
      const c = l.campaign || '(no campaign)';
      if (!campaigns.has(c)) campaigns.set(c, emptyAgg());
      add(campaigns.get(c)!, l);
      const p = l.platform ?? 'unassigned';
      if (!platforms.has(p)) platforms.set(p, emptyAgg());
      add(platforms.get(p)!, l);
      add(weekdays[weekday(l.date)], l);
    }
    const rank = (m: Map<string, Agg>) =>
      [...m.entries()].map(([name, a]) => ({ name, ...a, avgViews: avgViews(a) })).sort((x, y) => y.avgViews - x.avgViews || y.posts - x.posts);
    const wd = weekdays.map((a, i) => ({ name: WEEKDAYS[i], ...a, avgViews: avgViews(a) }));
    const best = wd.filter((d) => d.withResults).sort((x, y) => y.avgViews - x.avgViews)[0] ?? null;
    return {
      totals: { ...totals, avgViews: avgViews(totals) },
      campaigns: rank(campaigns),
      platforms: rank(platforms),
      weekdays: wd,
      bestWeekday: best?.name ?? null,
      top: logs
        .filter((l) => l.views !== null)
        .sort((x, y) => (y.views ?? 0) - (x.views ?? 0))
        .slice(0, 5),
    };
  }

  private async find(b: Business, id: string) {
    const l = await this.prisma.log.findFirst({ where: { id, businessId: b.id } });
    if (!l) throw new NotFoundException('Log not found');
    return l;
  }
}
