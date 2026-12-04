import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  HttpException,
  Injectable,
  NotFoundException,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Business } from '@prisma/client';
import { BillingService, isPro } from '../billing/billing.service';
import { PrismaService } from './prisma.service';

const IS_PUBLIC = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Signed-in users without an active subscription may still use these routes (account and billing). */
const ALLOW_UNPAID = 'allowUnpaid';
export const AllowUnpaid = () => SetMetadata(ALLOW_UNPAID, true);

/** 402: the user must subscribe before using the app. The web app shows its paywall on this. */
export class SubscriptionRequiredException extends HttpException {
  constructor() {
    super({ statusCode: 402, error: 'subscription_required', message: 'Subscribe to Statusly Pro to use the app.' }, 402);
  }
}

/**
 * Global guard: requires a valid Bearer token and an active subscription
 * (except on @AllowUnpaid routes), and for any route with a `:bid` param,
 * checks the business belongs to the user (FR-1 scoping).
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private jwt: JwtService,
    private reflector: Reflector,
    private prisma: PrismaService,
    private billing: BillingService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest();
    const header: string = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) throw new UnauthorizedException();
    try {
      const payload = await this.jwt.verifyAsync<{ sub: string }>(token);
      req.userId = payload.sub;
    } catch {
      throw new UnauthorizedException();
    }
    if (!this.reflector.getAllAndOverride<boolean>(ALLOW_UNPAID, [ctx.getHandler(), ctx.getClass()])) {
      const user = await this.prisma.user.findUnique({ where: { id: req.userId }, select: { proUntil: true } });
      if (!user) throw new UnauthorizedException();
      // Lapsed? billing.current() first checks Paystack for a renewal we haven't heard about.
      if (!isPro(user) && !isPro(await this.billing.current(req.userId))) throw new SubscriptionRequiredException();
    }
    const bid: string | undefined = req.params?.bid;
    if (bid) {
      const business = await this.prisma.business.findUnique({ where: { id: bid } });
      if (!business || business.ownerId !== req.userId) throw new NotFoundException('Business not found');
      req.business = business;
    }
    return true;
  }
}

export const UserId = createParamDecorator((_: unknown, ctx: ExecutionContext): string => ctx.switchToHttp().getRequest().userId);
export const Biz = createParamDecorator((_: unknown, ctx: ExecutionContext): Business => ctx.switchToHttp().getRequest().business);
