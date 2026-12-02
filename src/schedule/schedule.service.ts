import { Injectable } from '@nestjs/common';
import type { Business } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { logOut, LogOut, postOut, sequenceOut } from '../common/serialize';
import { expandAll, Occurrence } from './engine';

export type OccurrenceOut = Occurrence & { log: LogOut | null };

@Injectable()
export class ScheduleService {
  constructor(private prisma: PrismaService) {}

  /** Raw occurrences between two local dates (inclusive). */
  async expand(b: Business, from: string, to: string): Promise<Occurrence[]> {
    const [posts, sequences, accounts] = await Promise.all([
      this.prisma.post.findMany({ where: { businessId: b.id } }),
      this.prisma.sequence.findMany({ where: { businessId: b.id } }),
      this.prisma.account.findMany({ where: { businessId: b.id } }),
    ]);
    return expandAll(
      { posts: posts.map(postOut), sequences: sequences.map(sequenceOut) },
      from,
      to,
      { tz: b.timezone, accounts: accounts.map((a) => ({ id: a.id, platform: a.platform, handle: a.handle })) },
    );
  }

  /** Occurrences joined with their posted log, if any. */
  async occurrences(b: Business, from: string, to: string): Promise<OccurrenceOut[]> {
    const [occ, logs] = await Promise.all([
      this.expand(b, from, to),
      this.prisma.log.findMany({ where: { businessId: b.id, date: { gte: from, lte: to } } }),
    ]);
    const byId = new Map(logs.map((l) => [l.id, logOut(l)]));
    return occ.map((o) => ({ ...o, log: byId.get(o.logId) ?? null }));
  }
}
