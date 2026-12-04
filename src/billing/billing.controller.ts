import { Body, Controller, Get, Headers, HttpCode, Logger, Post, RawBodyRequest, Req, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { AllowUnpaid, Public, UserId } from '../common/auth';
import { ZodPipe } from '../common/validation';
import { BillingService } from './billing.service';
import { PaystackService } from './paystack.service';

const verifySchema = z.object({ reference: z.string().trim().min(1).max(200) });

@AllowUnpaid()
@Controller('billing')
export class BillingController {
  private log = new Logger('Billing');

  constructor(
    private billing: BillingService,
    private paystack: PaystackService,
  ) {}

  @Get()
  summary(@UserId() userId: string) {
    return this.billing.summary(userId);
  }

  @Post('checkout')
  @HttpCode(200)
  checkout(@UserId() userId: string) {
    return this.billing.checkout(userId);
  }

  @Post('verify')
  @HttpCode(200)
  verify(@UserId() userId: string, @Body(new ZodPipe(verifySchema)) body: { reference: string }) {
    return this.billing.confirm(userId, body.reference);
  }

  @Post('cancel')
  @HttpCode(200)
  cancel(@UserId() userId: string) {
    return this.billing.cancel(userId);
  }

  /** Paystack webhook. Point Paystack's dashboard at https://<your-domain>/api/billing/webhook. */
  @Public()
  @Post('webhook')
  @HttpCode(200)
  async webhook(@Req() req: RawBodyRequest<Request>, @Headers('x-paystack-signature') signature?: string) {
    if (!this.paystack.validSignature(req.rawBody, signature)) throw new UnauthorizedException('Invalid signature');
    const { event, data } = (req.body ?? {}) as { event?: string; data?: Record<string, unknown> };
    if (!event || !data) return { ok: true };
    try {
      await this.billing.handleEvent(event, data);
    } catch (err) {
      // Respond with an error so Paystack retries the event later.
      this.log.error(`Webhook ${event} failed: ${(err as Error).message}`);
      throw err;
    }
    return { ok: true };
  }
}
