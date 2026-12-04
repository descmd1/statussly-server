import { resolve } from 'path';

export const UPLOAD_DIR = resolve(process.env.UPLOAD_DIR ?? 'uploads');
export const JWT_SECRET = process.env.JWT_SECRET ?? 'dev-only-secret';
export const JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET ?? 'dev-only-refresh-secret';
export const ACCESS_TOKEN_TTL = '15m';
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;
export const MAX_FILE_BYTES = 20 * 1024 * 1024; // FR-3

/** Public URL of the web app, used in email links and the Paystack return URL. */
export const APP_URL = (process.env.APP_URL ?? 'http://localhost:5173').replace(/\/+$/, '');

// Plans. Free users get these limits; Pro removes them.
export const FREE_LIMITS = { businesses: 1, media: 50 };
export const PRO_PLAN_NAME = 'Statusly Pro';
export const PRO_PRICE_KOBO = Number(process.env.PRO_PRICE_KOBO ?? 300_000); // ₦3,000 / month
export const PAYSTACK_SECRET_KEY = process.env.PAYSTACK_SECRET_KEY ?? '';

export const CLOUDINARY = {
  cloudName: process.env.CLOUD_NAME ?? '',
  apiKey: process.env.CLOUD_API_KEY ?? '',
  apiSecret: process.env.CLOUD_SECRET_KEY ?? '',
};

export const VAPID = {
  publicKey: process.env.VAPID_PUBLIC_KEY ?? '',
  privateKey: process.env.VAPID_PRIVATE_KEY ?? '',
  subject: process.env.VAPID_SUBJECT || `mailto:${process.env.EMAIL_USER ?? 'admin@example.com'}`,
};

export const EMAIL = {
  host: process.env.EMAIL_HOST ?? '',
  port: Number(process.env.EMAIL_PORT ?? 587),
  user: process.env.EMAIL_USER ?? '',
  pass: process.env.EMAIL_PASS ?? '',
  from: process.env.EMAIL_FROM ?? '',
};

export const ALLOWED_MIME: Record<string, { ext: string; kind: 'image' | 'video' }> = {
  'image/jpeg': { ext: '.jpg', kind: 'image' },
  'image/png': { ext: '.png', kind: 'image' },
  'image/webp': { ext: '.webp', kind: 'image' },
  'video/mp4': { ext: '.mp4', kind: 'video' },
  'video/webm': { ext: '.webm', kind: 'video' },
};

export const PLATFORMS = ['whatsapp', 'whatsapp_business', 'instagram', 'facebook', 'tiktok', 'snapchat'] as const;
