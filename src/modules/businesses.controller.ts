import { BadRequestException, Body, Controller, Delete, Get, Param, Post, Put } from '@nestjs/common';
import type { Business } from '@prisma/client';
import { IANAZone } from 'luxon';
import { z } from 'zod';
import { BillingService } from '../billing/billing.service';
import { Biz, UserId } from '../common/auth';
import { PrismaService } from '../common/prisma.service';
import { businessOut } from '../common/serialize';
import { StorageService } from '../common/storage.service';
import { businessSchema, ZodPipe } from '../common/validation';

type Body_ = z.infer<typeof businessSchema>;

function checkZone(tz?: string) {
  if (tz && !IANAZone.isValidZone(tz)) throw new BadRequestException('timezone: unknown time zone');
}

/** FR-1 Businesses */
@Controller('businesses')
export class BusinessesController {
  constructor(
    private prisma: PrismaService,
    private billing: BillingService,
    private storage: StorageService,
  ) {}

  @Get()
  async list(@UserId() userId: string) {
    const rows = await this.prisma.business.findMany({ where: { ownerId: userId }, orderBy: { createdAt: 'asc' } });
    return rows.map(businessOut);
  }

  @Post()
  async create(@UserId() userId: string, @Body(new ZodPipe(businessSchema)) body: Body_) {
    checkZone(body.timezone);
    await this.billing.assertCanAddBusiness(userId);
    const b = await this.prisma.business.create({ data: { ...body, ownerId: userId } });
    return businessOut(b);
  }

  @Put(':bid')
  async update(@Biz() b: Business, @Body(new ZodPipe(businessSchema)) body: Body_) {
    checkZone(body.timezone);
    return businessOut(await this.prisma.business.update({ where: { id: b.id }, data: body }));
  }

  @Delete(':bid')
  async remove(@Biz() b: Business, @Param('bid') _bid: string) {
    const media = await this.prisma.media.findMany({ where: { businessId: b.id }, select: { assetId: true, storage: true, kind: true } });
    await this.prisma.business.delete({ where: { id: b.id } });
    await this.storage.remove(media);
    return { ok: true };
  }
}
