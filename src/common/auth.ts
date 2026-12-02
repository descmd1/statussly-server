import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  Injectable,
  NotFoundException,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Business } from '@prisma/client';
import { PrismaService } from './prisma.service';

const IS_PUBLIC = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC, true);

/**
 * Global guard: requires a valid Bearer token, and for any route with a
 * `:bid` param, checks the business belongs to the user (FR-1 scoping).
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private jwt: JwtService,
    private reflector: Reflector,
    private prisma: PrismaService,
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
