import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { BillingController } from './billing/billing.controller';
import { BillingService } from './billing/billing.service';
import { PaystackService } from './billing/paystack.service';
import { AuthGuard } from './common/auth';
import { PrismaService } from './common/prisma.service';
import { StorageService } from './common/storage.service';
import { ACCESS_TOKEN_TTL, JWT_SECRET } from './config';
import { AccountsController } from './modules/accounts.controller';
import { AuthController } from './modules/auth.controller';
import { BusinessesController } from './modules/businesses.controller';
import { CaptionsController } from './modules/captions.controller';
import { LogsController } from './modules/logs.controller';
import { MediaController } from './modules/media.controller';
import { MailService } from './mail/mail.service';
import { PostsController } from './modules/posts.controller';
import { PushController } from './push/push.controller';
import { PushService } from './push/push.service';
import { SequencesController } from './modules/sequences.controller';
import { ScheduleController } from './schedule/schedule.controller';
import { ReminderService } from './reminders/reminder.service';
import { ScheduleService } from './schedule/schedule.service';

@Module({
  imports: [JwtModule.register({ global: true, secret: JWT_SECRET, signOptions: { expiresIn: ACCESS_TOKEN_TTL } })],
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
    BillingController,
    PushController,
  ],
  providers: [
    PrismaService,
    ScheduleService,
    MailService,
    StorageService,
    PaystackService,
    BillingService,
    ReminderService,
    PushService,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
