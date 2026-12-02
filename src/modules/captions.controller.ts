import { Body, Controller, Delete, Get, NotFoundException, Param, Post, Put } from '@nestjs/common';
import type { Business } from '@prisma/client';
import { z } from 'zod';
import { Biz } from '../common/auth';
import { PrismaService } from '../common/prisma.service';
import { captionOut } from '../common/serialize';
import { captionSchema, ZodPipe } from '../common/validation';

type Body_ = z.infer<typeof captionSchema>;

/** FR-4 Captions */
@Controller('businesses/:bid/captions')
export class CaptionsController {
  constructor(private prisma: PrismaService) {}

  @Get()
  async list(@Biz() b: Business) {
    const rows = await this.prisma.caption.findMany({ where: { businessId: b.id }, orderBy: { createdAt: 'desc' } });
    return rows.map(captionOut);
  }

  @Post()
  async create(@Biz() b: Business, @Body(new ZodPipe(captionSchema)) body: Body_) {
    return captionOut(await this.prisma.caption.create({ data: { ...body, businessId: b.id } }));
  }

  @Put(':id')
  async update(@Biz() b: Business, @Param('id') id: string, @Body(new ZodPipe(captionSchema)) body: Body_) {
    await this.find(b, id);
    return captionOut(await this.prisma.caption.update({ where: { id }, data: body }));
  }

  @Delete(':id')
  async remove(@Biz() b: Business, @Param('id') id: string) {
    await this.find(b, id);
    await this.prisma.caption.delete({ where: { id } });
    return { ok: true };
  }

  private async find(b: Business, id: string) {
    const c = await this.prisma.caption.findFirst({ where: { id, businessId: b.id } });
    if (!c) throw new NotFoundException('Caption not found');
    return c;
  }
}
