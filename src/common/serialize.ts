import type { Account, Business, Caption, Log, Media, Post, Sequence } from '@prisma/client';
import type { Every, PostIn, Repeat, SequenceIn, SetIn } from '../schedule/engine';

export function parseArr<T = string>(s: string): T[] {
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

const spreadOf = (from: string | null, to: string | null) => (from && to ? { from, to } : null);

export const businessOut = (b: Business) => ({ id: b.id, name: b.name, color: b.color, timezone: b.timezone, createdAt: b.createdAt });

export const accountOut = (a: Account) => ({ id: a.id, platform: a.platform, handle: a.handle, isDefault: a.isDefault });

export const captionOut = (c: Caption) => ({ id: c.id, title: c.title, text: c.text, price: c.price, phone: c.phone });

export const mediaOut = (m: Media, posted = false) => ({
  id: m.id,
  kind: m.kind,
  name: m.name,
  mime: m.mime,
  size: m.size,
  url: m.storage === 'cloudinary' ? m.url : `/files/${m.assetId}`,
  createdAt: m.createdAt,
  posted,
});

export const postOut = (p: Post): PostIn & { updatedAt: Date } => ({
  id: p.id,
  mediaIds: parseArr(p.mediaIds),
  caption: p.caption,
  campaign: p.campaign,
  accounts: parseArr(p.accounts),
  date: p.date,
  time: p.time,
  spread: spreadOf(p.spreadFrom, p.spreadTo),
  repeat: p.repeat as Repeat,
  days: parseArr<number>(p.days),
  until: p.until,
  paused: p.paused,
  updatedAt: p.updatedAt,
});

export const sequenceOut = (s: Sequence): SequenceIn & { pausedAt: Date | null } => ({
  id: s.id,
  name: s.name,
  campaign: s.campaign,
  accounts: parseArr(s.accounts),
  date: s.date,
  time: s.time,
  spread: spreadOf(s.spreadFrom, s.spreadTo),
  every: s.every as Every,
  n: s.n,
  loop: s.loop,
  until: s.until,
  paused: s.paused,
  pausedAt: s.pausedAt,
  sets: parseArr<SetIn>(s.sets),
});

export const logOut = (l: Log) => ({
  id: l.id,
  ref: l.ref,
  source: l.source,
  account: l.account,
  platform: l.platform,
  mediaIds: parseArr(l.mediaIds),
  caption: l.caption,
  campaign: l.campaign,
  date: l.date,
  time: l.time,
  postedAt: l.postedAt,
  views: l.views,
  replies: l.replies,
  orders: l.orders,
});

export type LogOut = ReturnType<typeof logOut>;
