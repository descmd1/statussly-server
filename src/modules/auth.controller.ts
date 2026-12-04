import { BadRequestException, Body, ConflictException, Controller, Get, HttpCode, NotFoundException, Post, Put, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'crypto';
import { z } from 'zod';
import { BillingService, isPro } from '../billing/billing.service';
import { AllowUnpaid, Public, UserId } from '../common/auth';
import { PrismaService } from '../common/prisma.service';
import { authSchema, forgotSchema, prefsSchema, refreshSchema, resetSchema, ZodPipe } from '../common/validation';
import { APP_URL, JWT_REFRESH_SECRET, REFRESH_TOKEN_TTL_SECONDS } from '../config';
import { MailService } from '../mail/mail.service';
import { passwordResetEmail, welcomeEmail } from '../mail/templates';

type AuthBody = z.infer<typeof authSchema>;
type RefreshBody = z.infer<typeof refreshSchema>;
type RefreshPayload = { sub: string; jti: string };
type ResetBody = z.infer<typeof resetSchema>;

const RESET_TTL_MS = 60 * 60_000;
/** Don't send another reset email if one was sent this recently. */
const RESET_COOLDOWN_MS = 60_000;
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const userOut = (u: { id: string; email: string; name: string; remindersEnabled: boolean; proUntil: Date | null }) => ({
  id: u.id,
  email: u.email,
  name: u.name,
  remindersEnabled: u.remindersEnabled,
  /** Whether the user has an active subscription. Without one, the app shows only the paywall. */
  pro: isPro(u),
});

/**
 * A rotated token presented again within this window is treated as a benign race
 * (two tabs refreshing at once). Later than that, it is treated as stolen and
 * every session for the user is ended.
 */
const REUSE_GRACE_MS = 30_000;

@AllowUnpaid()
@Controller('auth')
export class AuthController {
  constructor(
    private prisma: PrismaService,
    private jwt: JwtService,
    private mail: MailService,
    private billing: BillingService,
  ) {}

  /** Issues a short-lived access token and a new refresh token for the user. */
  private async issueTokens(userId: string) {
    const now = new Date();
    await this.prisma.refreshToken.deleteMany({ where: { userId, expiresAt: { lt: now } } });
    const row = await this.prisma.refreshToken.create({
      data: { userId, expiresAt: new Date(now.getTime() + REFRESH_TOKEN_TTL_SECONDS * 1000) },
    });
    const [token, refreshToken] = await Promise.all([
      this.jwt.signAsync({ sub: userId }),
      this.jwt.signAsync({ sub: userId, jti: row.id }, { secret: JWT_REFRESH_SECRET, expiresIn: REFRESH_TOKEN_TTL_SECONDS }),
    ]);
    return { token, refreshToken };
  }

  private async session(user: { id: string; email: string; name: string; remindersEnabled: boolean; proUntil: Date | null }) {
    return { ...(await this.issueTokens(user.id)), user: userOut(user) };
  }

  private async verifyRefresh(token: string, ignoreExpiration = false): Promise<RefreshPayload | null> {
    try {
      const payload = await this.jwt.verifyAsync<RefreshPayload>(token, { secret: JWT_REFRESH_SECRET, ignoreExpiration });
      return payload.sub && payload.jti ? payload : null;
    } catch {
      return null;
    }
  }

  @Public()
  @Post('register')
  async register(@Body(new ZodPipe(authSchema)) body: AuthBody) {
    if (await this.prisma.user.findUnique({ where: { email: body.email } })) {
      throw new ConflictException('An account with this email already exists');
    }
    const user = await this.prisma.user.create({
      data: { email: body.email, name: body.name ?? '', passwordHash: await bcrypt.hash(body.password, 10) },
    });
    this.mail.sendInBackground(user.email, welcomeEmail(user.name));
    return this.session(user);
  }

  @Public()
  @Post('login')
  async login(@Body(new ZodPipe(authSchema)) body: AuthBody) {
    const user = await this.prisma.user.findUnique({ where: { email: body.email } });
    if (!user || !(await bcrypt.compare(body.password, user.passwordHash))) {
      throw new UnauthorizedException('Wrong email or password');
    }
    return this.session(user);
  }

  /** Swaps a refresh token for a new access token and a new refresh token. The old one stops working. */
  @Public()
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Body(new ZodPipe(refreshSchema)) body: RefreshBody) {
    const payload = await this.verifyRefresh(body.refreshToken);
    if (!payload) throw new UnauthorizedException();
    const row = await this.prisma.refreshToken.findUnique({ where: { id: payload.jti } });
    if (!row || row.userId !== payload.sub || row.expiresAt < new Date()) throw new UnauthorizedException();

    if (row.revokedAt) {
      if (Date.now() - row.revokedAt.getTime() > REUSE_GRACE_MS) {
        await this.prisma.refreshToken.updateMany({ where: { userId: row.userId, revokedAt: null }, data: { revokedAt: new Date() } });
      }
      throw new UnauthorizedException();
    }

    // Claim the token atomically so two concurrent requests can't both rotate it.
    const claimed = await this.prisma.refreshToken.updateMany({ where: { id: row.id, revokedAt: null }, data: { revokedAt: new Date() } });
    if (claimed.count === 0) throw new UnauthorizedException();
    return this.issueTokens(row.userId);
  }

  /** Revokes the given refresh token (this device only). Always succeeds. */
  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(@Body(new ZodPipe(refreshSchema)) body: RefreshBody) {
    const payload = await this.verifyRefresh(body.refreshToken, true);
    if (payload) {
      await this.prisma.refreshToken.updateMany({ where: { id: payload.jti, revokedAt: null }, data: { revokedAt: new Date() } });
    }
  }

  /** Emails a password reset link. Always succeeds, so it can't be used to discover which emails have accounts. */
  @Public()
  @Post('forgot')
  @HttpCode(204)
  async forgot(@Body(new ZodPipe(forgotSchema)) body: { email: string }) {
    const user = await this.prisma.user.findUnique({ where: { email: body.email } });
    if (!user) return;
    const recent = await this.prisma.passwordReset.findFirst({
      where: { userId: user.id, createdAt: { gt: new Date(Date.now() - RESET_COOLDOWN_MS) } },
    });
    if (recent) return;
    const token = randomBytes(32).toString('hex');
    await this.prisma.passwordReset.create({
      data: { userId: user.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + RESET_TTL_MS) },
    });
    this.mail.sendInBackground(user.email, passwordResetEmail(`${APP_URL}/reset-password?token=${token}`));
  }

  /** Sets a new password from an emailed reset link, and signs the user out everywhere. */
  @Public()
  @Post('reset')
  @HttpCode(204)
  async reset(@Body(new ZodPipe(resetSchema)) body: ResetBody) {
    const row = await this.prisma.passwordReset.findUnique({ where: { tokenHash: sha256(body.token) } });
    if (!row || row.usedAt || row.expiresAt < new Date()) {
      throw new BadRequestException('This reset link is invalid or has expired. Ask for a new one.');
    }
    const claimed = await this.prisma.passwordReset.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
    if (claimed.count === 0) throw new BadRequestException('This reset link has already been used.');
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: row.userId }, data: { passwordHash: await bcrypt.hash(body.password, 10) } }),
      this.prisma.refreshToken.updateMany({ where: { userId: row.userId, revokedAt: null }, data: { revokedAt: now } }),
      this.prisma.passwordReset.updateMany({ where: { userId: row.userId, usedAt: null }, data: { usedAt: now } }),
    ]);
  }

  @Get('me')
  async me(@UserId() userId: string) {
    // current() also catches up with Paystack if the subscription renewed without a webhook.
    const user = await this.billing.current(userId).catch(() => null);
    if (!user) throw new NotFoundException();
    return { user: userOut(user) };
  }

  @Put('me')
  async updateMe(@UserId() userId: string, @Body(new ZodPipe(prefsSchema)) body: { remindersEnabled: boolean }) {
    const user = await this.prisma.user.update({ where: { id: userId }, data: { remindersEnabled: body.remindersEnabled } });
    return { user: userOut(user) };
  }
}
