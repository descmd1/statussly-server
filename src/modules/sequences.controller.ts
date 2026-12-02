import { Body, Controller, Delete, Get, NotFoundException, Param, Post, Put } from '@nestjs/common';
import type { Business, Sequence } from '@prisma/client';
import { DateTime } from 'luxon';
import { z } from 'zod';
import { Biz } from '../common/auth';
import { ownedAccountIds, ownedMediaIds } from '../common/owned';
import { PrismaService } from '../common/prisma.service';
import { sequenceOut } from '../common/serialize';
import { sequenceSchema, ZodPipe } from '../common/validation';
import { addDays, diffDays, liveStep, sequenceTimeline, todayIn } from '../schedule/engine';

type Body_ = z.infer<typeof sequenceSchema>;

/** FR-6 Sequences */
@Controller('businesses/:bid/sequences')
export class SequencesController {
  constructor(private prisma: PrismaService) {}

  private out(s: Sequence, tz: string) {
    const seq = sequenceOut(s);
    const today = todayIn(tz);
    return { ...seq, live: liveStep(seq, today), timeline: sequenceTimeline(seq, today) };
  }

  @Get()
  async list(@Biz() b: Business) {
    const rows = await this.prisma.sequence.findMany({ where: { businessId: b.id }, orderBy: { createdAt: 'desc' } });
    return rows.map((s) => this.out(s, b.timezone));
  }

  @Get(':id')
  async get(@Biz() b: Business, @Param('id') id: string) {
    return this.out(await this.find(b, id), b.timezone);
  }

  @Post()
  async create(@Biz() b: Business, @Body(new ZodPipe(sequenceSchema)) body: Body_) {
    const s = await this.prisma.sequence.create({ data: { ...(await this.data(b, body)), businessId: b.id } });
    return this.out(s, b.timezone);
  }

  @Put(':id')
  async update(@Biz() b: Business, @Param('id') id: string, @Body(new ZodPipe(sequenceSchema)) body: Body_) {
    await this.find(b, id);
    return this.out(await this.prisma.sequence.update({ where: { id }, data: await this.data(b, body) }), b.timezone);
  }

  @Post(':id/pause')
  async pause(@Biz() b: Business, @Param('id') id: string) {
    const s = await this.find(b, id);
    if (s.paused) return this.out(s, b.timezone);
    return this.out(await this.prisma.sequence.update({ where: { id }, data: { paused: true, pausedAt: new Date() } }), b.timezone);
  }

  /** Resuming shifts the schedule by the days spent paused, so it continues where it stopped. */
  @Post(':id/resume')
  async resume(@Biz() b: Business, @Param('id') id: string) {
    const s = await this.find(b, id);
    if (!s.paused) return this.out(s, b.timezone);
    let date = s.date;
    let until = s.until;
    if (s.pausedAt) {
      const pausedOn = DateTime.fromJSDate(s.pausedAt).setZone(b.timezone).toISODate()!;
      const shift = diffDays(todayIn(b.timezone), pausedOn);
      if (shift > 0 && s.date <= pausedOn) {
        date = addDays(s.date, shift);
        if (until) until = addDays(until, shift);
      }
    }
    return this.out(
      await this.prisma.sequence.update({ where: { id }, data: { paused: false, pausedAt: null, date, until } }),
      b.timezone,
    );
  }

  @Delete(':id')
  async remove(@Biz() b: Business, @Param('id') id: string) {
    await this.find(b, id);
    await this.prisma.sequence.delete({ where: { id } });
    return { ok: true };
  }

  private async find(b: Business, id: string) {
    const s = await this.prisma.sequence.findFirst({ where: { id, businessId: b.id } });
    if (!s) throw new NotFoundException('Sequence not found');
    return s;
  }

  private async data(b: Business, body: Body_) {
    const sets = await Promise.all(
      body.sets.map(async (set) => ({ mediaIds: await ownedMediaIds(this.prisma, b.id, set.mediaIds), caption: set.caption })),
    );
    return {
      name: body.name,
      campaign: body.campaign,
      accounts: JSON.stringify(await ownedAccountIds(this.prisma, b.id, body.accounts)),
      date: body.date,
      time: body.time,
      spreadFrom: body.spread?.from ?? null,
      spreadTo: body.spread?.to ?? null,
      every: body.every,
      n: body.n,
      loop: body.loop,
      until: body.until,
      sets: JSON.stringify(sets.filter((s) => s.mediaIds.length || s.caption.trim())),
    };
  }
}
