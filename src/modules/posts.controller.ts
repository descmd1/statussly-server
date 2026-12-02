import { Body, Controller, Delete, Get, NotFoundException, Param, Post, Put } from '@nestjs/common';
import type { Business } from '@prisma/client';
import { z } from 'zod';
import { Biz } from '../common/auth';
import { ownedAccountIds, ownedMediaIds } from '../common/owned';
import { PrismaService } from '../common/prisma.service';
import { postOut } from '../common/serialize';
import { postSchema, ZodPipe } from '../common/validation';

type Body_ = z.infer<typeof postSchema>;

/** FR-5 Scheduling */
@Controller('businesses/:bid/posts')
export class PostsController {
  constructor(private prisma: PrismaService) {}

  @Get()
  async list(@Biz() b: Business) {
    const rows = await this.prisma.post.findMany({ where: { businessId: b.id }, orderBy: [{ date: 'asc' }, { time: 'asc' }] });
    return rows.map(postOut);
  }

  @Get(':id')
  async get(@Biz() b: Business, @Param('id') id: string) {
    return postOut(await this.find(b, id));
  }

  @Post()
  async create(@Biz() b: Business, @Body(new ZodPipe(postSchema)) body: Body_) {
    return postOut(await this.prisma.post.create({ data: { ...(await this.data(b, body)), businessId: b.id } }));
  }

  @Put(':id')
  async update(@Biz() b: Business, @Param('id') id: string, @Body(new ZodPipe(postSchema)) body: Body_) {
    await this.find(b, id);
    return postOut(await this.prisma.post.update({ where: { id }, data: await this.data(b, body) }));
  }

  @Delete(':id')
  async remove(@Biz() b: Business, @Param('id') id: string) {
    await this.find(b, id);
    await this.prisma.post.delete({ where: { id } });
    return { ok: true };
  }

  private async find(b: Business, id: string) {
    const p = await this.prisma.post.findFirst({ where: { id, businessId: b.id } });
    if (!p) throw new NotFoundException('Post not found');
    return p;
  }

  private async data(b: Business, body: Body_) {
    return {
      mediaIds: JSON.stringify(await ownedMediaIds(this.prisma, b.id, body.mediaIds)),
      accounts: JSON.stringify(await ownedAccountIds(this.prisma, b.id, body.accounts)),
      caption: body.caption,
      campaign: body.campaign,
      date: body.date,
      time: body.time,
      spreadFrom: body.spread?.from ?? null,
      spreadTo: body.spread?.to ?? null,
      repeat: body.repeat,
      days: JSON.stringify([...new Set(body.days)].sort()),
      until: body.repeat === 'once' ? null : body.until,
      paused: body.paused,
    };
  }
}
