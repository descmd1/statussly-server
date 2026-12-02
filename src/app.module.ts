import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { AuthGuard } from './common/auth';
import { PrismaService } from './common/prisma.service';
import { JWT_SECRET } from './config';
import { AccountsController } from './modules/accounts.controller';
import { AuthController } from './modules/auth.controller';
import { BusinessesController } from './modules/businesses.controller';
import { CaptionsController } from './modules/captions.controller';
import { LogsController } from './modules/logs.controller';
import { MediaController } from './modules/media.controller';
import { PostsController } from './modules/posts.controller';
import { SequencesController } from './modules/sequences.controller';
import { ScheduleController } from './schedule/schedule.controller';
import { ScheduleService } from './schedule/schedule.service';

@Module({
  imports: [JwtModule.register({ global: true, secret: JWT_SECRET, signOptions: { expiresIn: '30d' } })],
  controllers: [
    AuthController,
    BusinessesController,
    AccountsController,
    CaptionsController,
    MediaController,
    PostsController,
    SequencesController,
    ScheduleController,
    LogsController,
  ],
  providers: [PrismaService, ScheduleService, { provide: APP_GUARD, useClass: AuthGuard }],
})
export class AppModule {}
