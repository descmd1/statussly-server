import { BadRequestException, PipeTransform } from '@nestjs/common';
import { z, ZodTypeAny } from 'zod';
import { PLATFORMS } from '../config';

export class ZodPipe<T extends ZodTypeAny> implements PipeTransform<unknown, z.infer<T>> {
  constructor(private schema: T) {}
  transform(value: unknown): z.infer<T> {
    const r = this.schema.safeParse(value);
    if (!r.success) {
      throw new BadRequestException(r.error.issues.map((i) => (i.path.length ? `${i.path.join('.')}: ` : '') + i.message).join('; '));
    }
    return r.data;
  }
}

export const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be a date (YYYY-MM-DD)');
export const zTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'must be a time (HH:mm)');
const zSpread = z
  .object({ from: zTime, to: zTime })
  .nullable()
  .refine((s) => !s || s.to > s.from, 'end time must be after start time');
const zIds = z.array(z.string().max(64)).max(200);

export const authSchema = z.object({
  email: z.string().trim().toLowerCase().email('enter a valid email'),
  password: z.string().min(8, 'password must be at least 8 characters').max(200),
  name: z.string().trim().max(100).optional(),
});

export const refreshSchema = z.object({ refreshToken: z.string().min(1).max(2000) });
export const forgotSchema = z.object({ email: z.string().trim().toLowerCase().email('enter a valid email') });
export const resetSchema = z.object({
  token: z.string().min(1).max(200),
  password: z.string().min(8, 'password must be at least 8 characters').max(200),
});
export const prefsSchema = z.object({ remindersEnabled: z.boolean() });

export const businessSchema = z.object({
  name: z.string().trim().min(1, 'name is required').max(80),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  timezone: z.string().max(64).optional(),
});

export const accountSchema = z.object({
  platform: z.enum(PLATFORMS),
  handle: z.string().trim().min(1, 'handle or phone number is required').max(100),
  isDefault: z.boolean().default(false),
});

export const captionSchema = z.object({
  title: z.string().trim().min(1, 'name is required').max(80),
  text: z.string().max(5000).default(''),
  price: z.string().max(50).default(''),
  phone: z.string().max(50).default(''),
});

export const postSchema = z
  .object({
    mediaIds: zIds.default([]),
    caption: z.string().max(5000).default(''),
    campaign: z.string().trim().max(80).default(''),
    accounts: zIds.default([]),
    date: zDate,
    time: zTime.default('09:00'),
    spread: zSpread.default(null),
    repeat: z.enum(['once', 'daily', 'weekly']).default('once'),
    days: z.array(z.number().int().min(0).max(6)).max(7).default([]),
    until: zDate.nullable().default(null),
    paused: z.boolean().default(false),
  })
  .refine((p) => p.mediaIds.length > 0 || p.caption.trim().length > 0, { message: 'add media or a caption', path: ['mediaIds'] })
  .refine((p) => !p.until || p.until >= p.date, { message: 'end date must be on or after the start date', path: ['until'] });

export const sequenceSchema = z
  .object({
    name: z.string().trim().min(1, 'name is required').max(80),
    campaign: z.string().trim().max(80).default(''),
    accounts: zIds.default([]),
    date: zDate,
    time: zTime.default('09:00'),
    spread: zSpread.default(null),
    every: z.enum(['expire', 'days', 'weekly']).default('expire'),
    n: z.number().int().min(1).max(60).default(1),
    loop: z.boolean().default(false),
    until: zDate.nullable().default(null),
    sets: z
      .array(z.object({ mediaIds: zIds.default([]), caption: z.string().max(5000).default('') }))
      .min(1, 'add at least one set')
      .max(200),
  })
  .refine((s) => s.sets.every((x) => x.mediaIds.length > 0 || x.caption.trim().length > 0), {
    message: 'every set needs media or a caption',
    path: ['sets'],
  })
  .refine((s) => !s.until || s.until >= s.date, { message: 'end date must be on or after the start date', path: ['until'] });

export const resultsSchema = z.object({
  views: z.number().int().min(0).nullable().optional(),
  replies: z.number().int().min(0).nullable().optional(),
  orders: z.number().int().min(0).nullable().optional(),
});

export const markPostedSchema = z.object({ key: z.string().min(1).max(300), date: zDate });
export const idsSchema = z.object({ ids: z.array(z.string()).min(1).max(500) });
export const rangeSchema = z
  .object({ from: zDate, to: zDate })
  .refine((r) => r.to >= r.from, 'to must be on or after from')
  .refine((r) => (Date.parse(r.to) - Date.parse(r.from)) / 86_400_000 <= 62, 'range is limited to 62 days');
