import { BadRequestException } from '@nestjs/common';
import { PrismaService } from './prisma.service';

/** Keeps only ids that belong to the business, preserving order and dropping duplicates. */
export async function ownedMediaIds(prisma: PrismaService, businessId: string, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const rows = await prisma.media.findMany({ where: { businessId, id: { in: ids } }, select: { id: true } });
  const ok = new Set(rows.map((r) => r.id));
  return [...new Set(ids)].filter((id) => ok.has(id));
}

/** Filters account ids to the business; requires at least one when the business has accounts (FR-5). */
export async function ownedAccountIds(prisma: PrismaService, businessId: string, ids: string[]): Promise<string[]> {
  const rows = await prisma.account.findMany({ where: { businessId }, select: { id: true } });
  const ok = new Set(rows.map((r) => r.id));
  const kept = [...new Set(ids)].filter((id) => ok.has(id));
  if (rows.length && !kept.length) throw new BadRequestException('accounts: choose at least one account');
  return kept;
}
