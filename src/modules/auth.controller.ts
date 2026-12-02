import { Body, ConflictException, Controller, Get, NotFoundException, Post, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { z } from 'zod';
import { Public, UserId } from '../common/auth';
import { PrismaService } from '../common/prisma.service';
import { authSchema, ZodPipe } from '../common/validation';

type AuthBody = z.infer<typeof authSchema>;

@Controller('auth')
export class AuthController {
  constructor(
    private prisma: PrismaService,
    private jwt: JwtService,
  ) {}

  private async session(user: { id: string; email: string; name: string }) {
    return { token: await this.jwt.signAsync({ sub: user.id }), user: { id: user.id, email: user.email, name: user.name } };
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

  @Get('me')
  async me(@UserId() userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException();
    return { user: { id: user.id, email: user.email, name: user.name } };
  }
}
