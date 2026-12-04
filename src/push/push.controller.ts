import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { z } from 'zod';
import { Public, UserId } from '../common/auth';
import { ZodPipe } from '../common/validation';
import { PushService } from './push.service';

const subscribeSchema = z.object({
  endpoint: z.string().url().max(2000),
  keys: z.object({ p256dh: z.string().min(1).max(500), auth: z.string().min(1).max(500) }),
});
const unsubscribeSchema = z.object({ endpoint: z.string().max(2000) });

@Controller('push')
export class PushController {
  constructor(private push: PushService) {}

  /** The VAPID public key browsers need to subscribe; null when push isn't set up on the server. */
  @Public()
  @Get('key')
  key() {
    return { publicKey: this.push.publicKey };
  }

  @Post('subscribe')
  @HttpCode(204)
  async subscribe(@UserId() userId: string, @Body(new ZodPipe(subscribeSchema)) body: z.infer<typeof subscribeSchema>) {
    await this.push.subscribe(userId, body);
  }

  @Post('unsubscribe')
  @HttpCode(204)
  async unsubscribe(@UserId() userId: string, @Body(new ZodPipe(unsubscribeSchema)) body: { endpoint: string }) {
    await this.push.unsubscribe(userId, body.endpoint);
  }
}
