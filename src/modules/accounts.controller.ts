import { Body, Controller, Delete, Get, NotFoundException, Param, Post, Put } from '@nestjs/common';
import type { Business } from '@prisma/client';
import { z } from 'zod';
import { Biz } from '../common/auth';
import { PrismaService } from '../common/prisma.service';
import { accountOut, parseArr } from '../common/serialize';
import { accountSchema, ZodPipe } from '../common/validation';

type Body_ = z.infer<typeof accountSchema>;

/** FR-2 Linked accounts */
@Controller('businesses/:bid/accounts')
export class AccountsController {
  constructor(private prisma: PrismaService) {}

  @Get()
  async list(@Biz() b: Business) {
    const rows = await this.prisma.account.findMany({ where: { businessId: b.id }, orderBy: { createdAt: 'asc' } });
    return rows.map(accountOut);
  }

  @Post()
  async create(@Biz() b: Business, @Body(new ZodPipe(accountSchema)) body: Body_) {
    return accountOut(await this.prisma.account.create({ data: { ...body, businessId: b.id } }));
  }

  @Put(':id')
  async update(@Biz() b: Business, @Param('id') id: string, @Body(new ZodPipe(accountSchema)) body: Body_) {
    await this.find(b, id);
    return accountOut(await this.prisma.account.update({ where: { id }, data: body }));
  }

  /** Removes the account and takes it off every scheduled post and sequence. */
  @Delete(':id')
  async remove(@Biz() b: Business, @Param('id') id: string) {
    await this.find(b, id);
    const [posts, seqs] = await Promise.all([
      this.prisma.post.findMany({ where: { businessId: b.id } }),
      this.prisma.sequence.findMany({ where: { businessId: b.id } }),
    ]);
    const strip = (s: string) => JSON.stringify(parseArr(s).filter((a) => a !== id));
    await this.prisma.$transaction([
      ...posts.filter((p) => parseArr(p.accounts).includes(id)).map((p) => this.prisma.post.update({ where: { id: p.id }, data: { accounts: strip(p.accounts) } })),
      ...seqs.filter((s) => parseArr(s.accounts).includes(id)).map((s) => this.prisma.sequence.update({ where: { id: s.id }, data: { accounts: strip(s.accounts) } })),
      this.prisma.account.delete({ where: { id } }),
    ]);
    return { ok: true };
  }

  private async find(b: Business, id: string) {
    const a = await this.prisma.account.findFirst({ where: { id, businessId: b.id } });
    if (!a) throw new NotFoundException('Account not found');
    return a;
  }
}
