import { resolve } from 'path';

export const UPLOAD_DIR = resolve(process.env.UPLOAD_DIR ?? 'uploads');
export const JWT_SECRET = process.env.JWT_SECRET ?? 'dev-only-secret';
export const MAX_FILE_BYTES = 20 * 1024 * 1024; // FR-3

export const ALLOWED_MIME: Record<string, { ext: string; kind: 'image' | 'video' }> = {
  'image/jpeg': { ext: '.jpg', kind: 'image' },
  'image/png': { ext: '.png', kind: 'image' },
  'image/webp': { ext: '.webp', kind: 'image' },
  'video/mp4': { ext: '.mp4', kind: 'video' },
  'video/webm': { ext: '.webm', kind: 'video' },
};

export const PLATFORMS = ['whatsapp', 'whatsapp_business', 'instagram', 'facebook', 'tiktok', 'snapchat'] as const;
