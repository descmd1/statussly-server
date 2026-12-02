import {
  addDays,
  diffDays,
  expandAll,
  expandPost,
  expandSequence,
  liveStep,
  PostIn,
  sequenceTimeline,
  SequenceIn,
  spreadTimes,
  weekday,
} from './engine';

const ctx = {
  tz: 'Africa/Lagos',
  accounts: [
    { id: 'wa', platform: 'whatsapp', handle: '+2348000000000' },
    { id: 'ig', platform: 'instagram', handle: '@shop' },
  ],
};

const post = (over: Partial<PostIn> = {}): PostIn => ({
  id: 'p1',
  mediaIds: ['m1'],
  caption: 'New stock',
  campaign: 'Promo',
  accounts: ['wa'],
  date: '2026-12-01',
  time: '09:00',
  spread: null,
  repeat: 'once',
  days: [],
  until: null,
  paused: false,
  ...over,
});

const seq = (over: Partial<SequenceIn> = {}): SequenceIn => ({
  id: 's1',
  name: 'Drop',
  campaign: 'Xmas',
  accounts: ['wa'],
  date: '2026-12-01',
  time: '08:00',
  spread: null,
  every: 'expire',
  n: 1,
  loop: false,
  until: null,
  paused: false,
  sets: [
    { mediaIds: ['a'], caption: 'one' },
    { mediaIds: ['b'], caption: 'two' },
    { mediaIds: ['c'], caption: 'three' },
  ],
  ...over,
});

describe('date helpers', () => {
  it('adds and diffs days across month and year boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(diffDays('2027-01-02', '2026-12-30')).toBe(3);
  });
  it('computes weekdays', () => {
    expect(weekday('2026-11-30')).toBe(1); // Monday
    expect(weekday('2026-12-06')).toBe(0); // Sunday
  });
});

describe('spreadTimes', () => {
  it('spreads items evenly including both ends', () => {
    expect(spreadTimes({ from: '09:00', to: '18:00' }, 4)).toEqual(['09:00', '12:00', '15:00', '18:00']);
  });
  it('uses the start time for a single item', () => {
    expect(spreadTimes({ from: '09:00', to: '18:00' }, 1)).toEqual(['09:00']);
  });
});

describe('expandPost', () => {
  it('emits a one-off post once, in range only', () => {
    expect(expandPost(post(), '2026-11-30', '2026-12-07', ctx)).toHaveLength(1);
    expect(expandPost(post(), '2026-12-02', '2026-12-07', ctx)).toHaveLength(0);
  });

  it('computes the UTC instant from the business time zone (WAT = UTC+1)', () => {
    const [o] = expandPost(post(), '2026-12-01', '2026-12-01', ctx);
    expect(o.at).toBe('2026-12-01T08:00:00.000Z');
  });

  it('fans out one occurrence per target account with stable keys', () => {
    const occ = expandPost(post({ accounts: ['wa', 'ig'] }), '2026-12-01', '2026-12-01', ctx);
    expect(occ.map((o) => o.key)).toEqual(['p1@wa', 'p1@ig']);
    expect(occ.map((o) => o.platform)).toEqual(['whatsapp', 'instagram']);
    expect(occ[0].logId).toBe('p1@wa|2026-12-01');
  });

  it('emits an unassigned occurrence when no accounts are targeted', () => {
    const [o] = expandPost(post({ accounts: [] }), '2026-12-01', '2026-12-01', ctx);
    expect(o.key).toBe('p1');
    expect(o.accountId).toBeNull();
  });

  it('ignores deleted accounts', () => {
    const occ = expandPost(post({ accounts: ['wa', 'gone'] }), '2026-12-01', '2026-12-01', ctx);
    expect(occ).toHaveLength(1);
  });

  it('spreads items one per slot', () => {
    const occ = expandPost(
      post({ mediaIds: ['a', 'b', 'c'], spread: { from: '09:00', to: '18:00' } }),
      '2026-12-01',
      '2026-12-01',
      ctx,
    );
    expect(occ.map((o) => [o.key, o.time, o.mediaIds])).toEqual([
      ['p1#0@wa', '09:00', ['a']],
      ['p1#1@wa', '13:30', ['b']],
      ['p1#2@wa', '18:00', ['c']],
    ]);
  });

  it('repeats daily until the end date', () => {
    const occ = expandPost(post({ repeat: 'daily', until: '2026-12-03' }), '2026-11-25', '2026-12-31', ctx);
    expect(occ.map((o) => o.date)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
  });

  it('repeats weekly on chosen weekdays', () => {
    // Mondays (1) and Fridays (5) in the first two weeks of December 2026
    const occ = expandPost(post({ repeat: 'weekly', days: [1, 5] }), '2026-12-01', '2026-12-14', ctx);
    expect(occ.map((o) => o.date)).toEqual(['2026-12-04', '2026-12-07', '2026-12-11', '2026-12-14']);
  });

  it('defaults weekly with no days to the start weekday', () => {
    const occ = expandPost(post({ repeat: 'weekly' }), '2026-12-01', '2026-12-15', ctx);
    expect(occ.map((o) => o.date)).toEqual(['2026-12-01', '2026-12-08', '2026-12-15']);
  });

  it('emits nothing when paused', () => {
    expect(expandPost(post({ paused: true }), '2026-12-01', '2026-12-01', ctx)).toHaveLength(0);
  });
});

describe('expandSequence', () => {
  it('posts the next set as the previous one expires, then stops', () => {
    const occ = expandSequence(seq(), '2026-11-01', '2026-12-31', ctx);
    expect(occ.map((o) => [o.date, o.caption, o.key])).toEqual([
      ['2026-12-01', 'one', 's1~0@wa'],
      ['2026-12-02', 'two', 's1~1@wa'],
      ['2026-12-03', 'three', 's1~2@wa'],
    ]);
  });

  it('supports every N days and weekly', () => {
    expect(expandSequence(seq({ every: 'days', n: 3 }), '2026-12-01', '2026-12-31', ctx).map((o) => o.date)).toEqual([
      '2026-12-01',
      '2026-12-04',
      '2026-12-07',
    ]);
    expect(expandSequence(seq({ every: 'weekly' }), '2026-12-01', '2026-12-31', ctx).map((o) => o.date)).toEqual([
      '2026-12-01',
      '2026-12-08',
      '2026-12-15',
    ]);
  });

  it('loops from set 1 until the end date', () => {
    const occ = expandSequence(seq({ loop: true, until: '2026-12-05' }), '2026-12-01', '2026-12-31', ctx);
    expect(occ.map((o) => o.caption)).toEqual(['one', 'two', 'three', 'one', 'two']);
  });

  it('starts mid-sequence when the range starts later', () => {
    const occ = expandSequence(seq({ loop: true }), '2026-12-05', '2026-12-06', ctx);
    expect(occ.map((o) => [o.date, o.setIndex])).toEqual([
      ['2026-12-05', 1],
      ['2026-12-06', 2],
    ]);
  });

  it('reports the live step and timeline', () => {
    const s = seq();
    expect(liveStep(s, '2026-11-30')).toBe(-1);
    expect(liveStep(s, '2026-12-02')).toBe(1);
    expect(liveStep(s, '2026-12-04')).toBeNull();
    const tl = sequenceTimeline(s, '2026-12-02');
    expect(tl.map((e) => [e.date, e.live, e.done])).toEqual([
      ['2026-12-01', false, true],
      ['2026-12-02', true, false],
      ['2026-12-03', false, false],
    ]);
  });

  it('shows the current cycle for looping sequences', () => {
    const tl = sequenceTimeline(seq({ loop: true }), '2026-12-05');
    expect(tl.map((e) => e.date)).toEqual(['2026-12-04', '2026-12-05', '2026-12-06']);
    expect(tl[1].live).toBe(true);
  });
});

describe('expandAll', () => {
  it('merges posts and sequences sorted by time', () => {
    const occ = expandAll({ posts: [post()], sequences: [seq()] }, '2026-12-01', '2026-12-01', ctx);
    expect(occ.map((o) => o.ref)).toEqual(['s1', 'p1']);
  });
});
