/**
 * Scheduling engine (PRD FR-5, FR-6, data model).
 *
 * Occurrences are computed from posts and sequences at read time; nothing here
 * touches the database. All dates are local calendar dates (YYYY-MM-DD) and
 * times (HH:mm) in the business's time zone; `at` is the matching UTC instant.
 *
 * Occurrence key = source id, plus ~setIndex for sequences, #item when spread,
 * and @account per target account. Log id = key + "|" + date.
 */
import { DateTime } from 'luxon';

export type Repeat = 'once' | 'daily' | 'weekly';
export type Every = 'expire' | 'days' | 'weekly';

export interface Spread {
  from: string;
  to: string;
}

export interface PostIn {
  id: string;
  mediaIds: string[];
  caption: string;
  campaign: string;
  accounts: string[];
  date: string;
  time: string;
  spread: Spread | null;
  repeat: Repeat;
  days: number[];
  until: string | null;
  paused: boolean;
}

export interface SetIn {
  mediaIds: string[];
  caption: string;
}

export interface SequenceIn {
  id: string;
  name: string;
  campaign: string;
  accounts: string[];
  date: string;
  time: string;
  spread: Spread | null;
  every: Every;
  n: number;
  loop: boolean;
  until: string | null;
  paused: boolean;
  sets: SetIn[];
}

export interface AccountIn {
  id: string;
  platform: string;
  handle: string;
}

export interface Ctx {
  accounts: AccountIn[];
  tz: string;
}

export interface Occurrence {
  key: string;
  logId: string;
  source: 'post' | 'sequence';
  ref: string;
  title: string;
  setIndex: number | null;
  item: number | null;
  accountId: string | null;
  platform: string | null;
  handle: string | null;
  mediaIds: string[];
  caption: string;
  campaign: string;
  date: string;
  time: string;
  at: string;
}

// ---------------------------------------------------------------- date helpers

const DAY_MS = 86_400_000;

const toUtc = (d: string): number => {
  const [y, m, dd] = d.split('-').map(Number);
  return Date.UTC(y, m - 1, dd);
};
const fromUtc = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

export const addDays = (d: string, n: number): string => fromUtc(toUtc(d) + n * DAY_MS);
/** a - b in whole days */
export const diffDays = (a: string, b: string): number => Math.round((toUtc(a) - toUtc(b)) / DAY_MS);
/** 0 = Sunday … 6 = Saturday */
export const weekday = (d: string): number => new Date(toUtc(d)).getUTCDay();

const toMin = (t: string): number => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};
const pad = (n: number) => String(n).padStart(2, '0');
const fromMin = (m: number): string => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;

/** Today's local date in a time zone. */
export const todayIn = (tz: string, now: DateTime = DateTime.now()): string => now.setZone(tz).toISODate()!;

/** n evenly spaced times from spread.from to spread.to inclusive. */
export function spreadTimes(spread: Spread, n: number): string[] {
  const a = toMin(spread.from);
  const b = toMin(spread.to);
  if (n <= 1) return [spread.from];
  const step = (b - a) / (n - 1);
  return Array.from({ length: n }, (_, i) => fromMin(Math.round(a + step * i)));
}

interface Slot {
  item: number | null;
  time: string;
  mediaIds: string[];
}

/** Spread timing posts one item per slot; otherwise all media go out together. */
function slotsFor(mediaIds: string[], time: string, spread: Spread | null): Slot[] {
  if (spread && mediaIds.length > 1) {
    const times = spreadTimes(spread, mediaIds.length);
    return mediaIds.map((id, i) => ({ item: i, time: times[i], mediaIds: [id] }));
  }
  return [{ item: null, time: spread ? spread.from : time, mediaIds }];
}

type Base = Omit<Occurrence, 'key' | 'logId' | 'accountId' | 'platform' | 'handle' | 'at'>;

interface InnerCtx {
  byId: Map<string, AccountIn>;
  tz: string;
}

function emit(out: Occurrence[], ctx: InnerCtx, accountIds: string[], base: Base, keyBase: string) {
  const at = DateTime.fromISO(`${base.date}T${base.time}`, { zone: ctx.tz }).toUTC().toISO() ?? '';
  const targets = accountIds.map((id) => ctx.byId.get(id)).filter((a): a is AccountIn => !!a);
  if (!targets.length) {
    out.push({ ...base, key: keyBase, logId: `${keyBase}|${base.date}`, accountId: null, platform: null, handle: null, at });
    return;
  }
  for (const a of targets) {
    const key = `${keyBase}@${a.id}`;
    out.push({ ...base, key, logId: `${key}|${base.date}`, accountId: a.id, platform: a.platform, handle: a.handle, at });
  }
}

const inner = (ctx: Ctx): InnerCtx => ({ byId: new Map(ctx.accounts.map((a) => [a.id, a])), tz: ctx.tz });

// ----------------------------------------------------------------------- posts

export function postRunsOn(post: PostIn, d: string): boolean {
  if (d < post.date) return false;
  if (post.repeat === 'once') return d === post.date;
  if (post.until && d > post.until) return false;
  if (post.repeat === 'daily') return true;
  const days = post.days.length ? post.days : [weekday(post.date)];
  return days.includes(weekday(d));
}

function expandPostInner(post: PostIn, from: string, to: string, ctx: InnerCtx, out: Occurrence[]) {
  if (post.paused) return;
  let start = from > post.date ? from : post.date;
  let end = to;
  if (post.repeat === 'once') {
    if (post.date < from || post.date > to) return;
    start = end = post.date;
  } else if (post.until && post.until < end) {
    end = post.until;
  }
  for (let d = start; d <= end; d = addDays(d, 1)) {
    if (!postRunsOn(post, d)) continue;
    for (const s of slotsFor(post.mediaIds, post.time, post.spread)) {
      const keyBase = post.id + (s.item !== null ? `#${s.item}` : '');
      emit(out, ctx, post.accounts, {
        source: 'post',
        ref: post.id,
        title: post.campaign || 'Post',
        setIndex: null,
        item: s.item,
        mediaIds: s.mediaIds,
        caption: post.caption,
        campaign: post.campaign,
        date: d,
        time: s.time,
      }, keyBase);
    }
  }
}

export function expandPost(post: PostIn, from: string, to: string, ctx: Ctx): Occurrence[] {
  const out: Occurrence[] = [];
  expandPostInner(post, from, to, inner(ctx), out);
  return out;
}

// ------------------------------------------------------------------- sequences

/** Days between consecutive sets. "expire" = next set when the 24h Status expires. */
export function stepDays(seq: Pick<SequenceIn, 'every' | 'n'>): number {
  if (seq.every === 'weekly') return 7;
  if (seq.every === 'days') return Math.max(1, Math.floor(seq.n) || 1);
  return 1;
}

/** Last step index that will run, or Infinity for an open-ended loop. */
export function lastStep(seq: SequenceIn): number {
  if (!seq.sets.length) return -1;
  const step = stepDays(seq);
  let max = seq.loop ? Infinity : seq.sets.length - 1;
  if (seq.until) {
    const byUntil = Math.floor(diffDays(seq.until, seq.date) / step);
    max = Math.min(max, byUntil);
  }
  return max;
}

export const stepDate = (seq: SequenceIn, k: number): string => addDays(seq.date, k * stepDays(seq));

/**
 * The step that is live on `today`: -1 if the sequence has not started,
 * null if it has finished, otherwise the step index k (set = k % sets.length).
 */
export function liveStep(seq: SequenceIn, today: string): number | null {
  if (!seq.sets.length) return null;
  if (today < seq.date) return -1;
  const k = Math.floor(diffDays(today, seq.date) / stepDays(seq));
  return k > lastStep(seq) ? null : k;
}

export interface TimelineEntry {
  step: number;
  setIndex: number;
  date: string;
  live: boolean;
  done: boolean;
}

/** One cycle of sets (the current one for looping sequences), with dates. */
export function sequenceTimeline(seq: SequenceIn, today: string): TimelineEntry[] {
  const len = seq.sets.length;
  if (!len) return [];
  const live = liveStep(seq, today);
  const last = lastStep(seq);
  const cycle = seq.loop && live !== null && live > 0 ? Math.floor(live / len) : 0;
  const entries: TimelineEntry[] = [];
  for (let i = 0; i < len; i++) {
    const k = cycle * len + i;
    if (k > last) break;
    const date = stepDate(seq, k);
    entries.push({ step: k, setIndex: i, date, live: live === k, done: live === null ? true : live !== -1 && k < live });
  }
  return entries;
}

function expandSequenceInner(seq: SequenceIn, from: string, to: string, ctx: InnerCtx, out: Occurrence[]) {
  if (seq.paused || !seq.sets.length) return;
  const step = stepDays(seq);
  const last = lastStep(seq);
  let k = Math.max(0, Math.ceil(diffDays(from, seq.date) / step));
  for (; k <= last; k++) {
    const d = addDays(seq.date, k * step);
    if (d > to) break;
    const setIndex = k % seq.sets.length;
    const set = seq.sets[setIndex];
    for (const s of slotsFor(set.mediaIds, seq.time, seq.spread)) {
      const keyBase = `${seq.id}~${setIndex}` + (s.item !== null ? `#${s.item}` : '');
      emit(out, ctx, seq.accounts, {
        source: 'sequence',
        ref: seq.id,
        title: `${seq.name} · set ${setIndex + 1}`,
        setIndex,
        item: s.item,
        mediaIds: s.mediaIds,
        caption: set.caption,
        campaign: seq.campaign,
        date: d,
        time: s.time,
      }, keyBase);
    }
  }
}

export function expandSequence(seq: SequenceIn, from: string, to: string, ctx: Ctx): Occurrence[] {
  const out: Occurrence[] = [];
  expandSequenceInner(seq, from, to, inner(ctx), out);
  return out;
}

// ------------------------------------------------------------------------- all

export function expandAll(
  data: { posts: PostIn[]; sequences: SequenceIn[] },
  from: string,
  to: string,
  ctx: Ctx,
): Occurrence[] {
  const c = inner(ctx);
  const out: Occurrence[] = [];
  for (const p of data.posts) expandPostInner(p, from, to, c, out);
  for (const s of data.sequences) expandSequenceInner(s, from, to, c, out);
  return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.key.localeCompare(b.key)));
}
