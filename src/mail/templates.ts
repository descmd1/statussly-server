import { APP_URL } from '../config';

export interface Email {
  subject: string;
  text: string;
  html: string;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Wraps body HTML in a simple, email-client-safe layout. */
function layout(title: string, bodyHtml: string): string {
  return `<!doctype html>
<html><body style="margin:0;padding:24px;background:#f4f6f5;font-family:Arial,Helvetica,sans-serif;color:#1f2937">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center">
<table role="presentation" width="100%" style="max-width:520px;background:#ffffff;border-radius:12px;padding:28px" cellspacing="0" cellpadding="0">
<tr><td style="font-size:20px;font-weight:bold;color:#16a34a;padding-bottom:16px">Statusly</td></tr>
<tr><td style="font-size:18px;font-weight:bold;padding-bottom:12px">${esc(title)}</td></tr>
<tr><td style="font-size:15px;line-height:1.55">${bodyHtml}</td></tr>
</table>
<p style="font-size:12px;color:#6b7280;margin-top:16px">You're getting this because you have a Statusly account.</p>
</td></tr></table>
</body></html>`;
}

const button = (href: string, label: string) =>
  `<p style="margin:24px 0"><a href="${esc(href)}" style="background:#16a34a;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:bold;display:inline-block">${esc(label)}</a></p>`;

const naira = (kobo: number) => '₦' + (kobo / 100).toLocaleString('en-NG', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

const longDate = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Lagos' });

export function welcomeEmail(name: string): Email {
  const hi = name ? `Hi ${name},` : 'Hi,';
  return {
    subject: 'Welcome to Statusly',
    text: `${hi}\n\nWelcome to Statusly. Plan a week of Status and Story posts in one sitting, and we'll remind you by email when each one is due.\n\nGet started: ${APP_URL}\n`,
    html: layout(
      'Welcome to Statusly',
      `<p>${esc(hi)}</p><p>Plan a week of Status and Story posts in one sitting, and we'll remind you by email when each one is due.</p>${button(APP_URL, 'Open Statusly')}`,
    ),
  };
}

export function passwordResetEmail(link: string): Email {
  return {
    subject: 'Reset your Statusly password',
    text: `Someone asked to reset the password for your Statusly account.\n\nReset it here (the link works for 1 hour): ${link}\n\nIf this wasn't you, ignore this email; your password won't change.\n`,
    html: layout(
      'Reset your password',
      `<p>Someone asked to reset the password for your Statusly account.</p>${button(link, 'Choose a new password')}<p style="color:#6b7280;font-size:13px">The link works for 1 hour. If this wasn't you, ignore this email; your password won't change.</p>`,
    ),
  };
}

export interface ReminderItem {
  business: string;
  title: string;
  where: string; // e.g. "WhatsApp · @shop" or "Any account"
  time: string; // local HH:mm
  link: string; // opens the app at this post, ready to share
}

export function reminderEmail(items: ReminderItem[]): Email {
  const n = items.length;
  const subject = n === 1 ? `Time to post: ${items[0].title}` : `${n} posts are ready to post`;
  const lines = items.map((i) => `• ${i.time} · ${i.title} — ${i.where} (${i.business})\n  Share it: ${i.link}`).join('\n');
  const rows = items
    .map(
      (i) =>
        `<tr><td style="padding:8px 0;border-top:1px solid #e5e7eb"><a href="${esc(i.link)}" style="color:#1f2937;text-decoration:none"><strong>${esc(i.time)} · ${esc(i.title)}</strong></a><br><span style="color:#6b7280;font-size:13px">${esc(i.where)} · ${esc(i.business)} · </span><a href="${esc(i.link)}" style="color:#16a34a;font-size:13px">Share it</a></td></tr>`,
    )
    .join('');
  return {
    subject,
    text: `${n === 1 ? 'This post is' : 'These posts are'} due now:\n\n${lines}\n\nTurn off reminders in Settings: ${APP_URL}/settings\n`,
    html: layout(
      n === 1 ? 'A post is due now' : `${n} posts are due now`,
      `<table role="presentation" width="100%" cellspacing="0" cellpadding="0">${rows}</table>${button(items[0].link, n === 1 ? 'Share it now' : 'Open the first post')}<p style="color:#6b7280;font-size:13px">Don't want these? <a href="${esc(APP_URL)}/settings" style="color:#16a34a">Turn off reminders in Settings</a>.</p>`,
    ),
  };
}

export function receiptEmail(p: { amountKobo: number; reference: string; paidAt: Date; proUntil: Date }): Email {
  const amount = naira(p.amountKobo);
  return {
    subject: `Receipt for your Statusly Pro payment (${amount})`,
    text: `Thanks for subscribing to Statusly Pro.\n\nAmount: ${amount}\nDate: ${longDate(p.paidAt)}\nReference: ${p.reference}\nPro active until: ${longDate(p.proUntil)}\n\nManage your plan: ${APP_URL}/billing\n`,
    html: layout(
      'Payment received',
      `<p>Thanks for subscribing to Statusly Pro.</p>
<table role="presentation" cellspacing="0" cellpadding="0" style="font-size:14px">
<tr><td style="padding:4px 16px 4px 0;color:#6b7280">Amount</td><td><strong>${esc(amount)}</strong></td></tr>
<tr><td style="padding:4px 16px 4px 0;color:#6b7280">Date</td><td>${esc(longDate(p.paidAt))}</td></tr>
<tr><td style="padding:4px 16px 4px 0;color:#6b7280">Reference</td><td>${esc(p.reference)}</td></tr>
<tr><td style="padding:4px 16px 4px 0;color:#6b7280">Pro active until</td><td>${esc(longDate(p.proUntil))}</td></tr>
</table>${button(`${APP_URL}/billing`, 'Manage your plan')}`,
    ),
  };
}
