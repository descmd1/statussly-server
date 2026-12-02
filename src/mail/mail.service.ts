import { Injectable, Logger } from '@nestjs/common';
import { createTransport, Transporter } from 'nodemailer';
import { EMAIL } from '../config';
import type { Email } from './templates';

/**
 * Sends email over SMTP. If EMAIL_HOST/EMAIL_USER/EMAIL_PASS are not set,
 * emails are logged instead of sent, so local development works without SMTP.
 */
@Injectable()
export class MailService {
  private log = new Logger('Mail');
  private transport: Transporter | null = null;

  constructor() {
    if (EMAIL.host && EMAIL.user && EMAIL.pass) {
      this.transport = createTransport({
        host: EMAIL.host,
        port: EMAIL.port,
        secure: EMAIL.port === 465, // 587 upgrades to TLS with STARTTLS
        auth: { user: EMAIL.user, pass: EMAIL.pass },
      });
    } else {
      this.log.warn('EMAIL_HOST, EMAIL_USER or EMAIL_PASS is not set; emails will be logged, not sent');
    }
  }

  get enabled() {
    return this.transport !== null;
  }

  /** Sends an email. Throws if sending fails. */
  async send(to: string, email: Email): Promise<void> {
    if (!this.transport) {
      this.log.log(`[not sent] to=${to} subject="${email.subject}"`);
      return;
    }
    await this.transport.sendMail({
      from: EMAIL.from || `Statusly <${EMAIL.user}>`,
      to,
      subject: email.subject,
      text: email.text,
      html: email.html,
    });
  }

  /** Sends without blocking the caller. Failures are logged, never thrown. */
  sendInBackground(to: string, email: Email) {
    this.send(to, email).catch((err) => this.log.error(`Failed to send "${email.subject}" to ${to}: ${err?.message ?? err}`));
  }
}
