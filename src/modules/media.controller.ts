import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  UnsupportedMediaTypeException,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import type { Business } from '@prisma/client';
import { randomUUID } from 'crypto';
import { unlink } from 'fs/promises';
import { diskStorage } from 'multer';
import { tmpdir } from 'os';
import { z } from 'zod';
import { BillingService } from '../billing/billing.service';
import { Biz } from '../common/auth';
import { PrismaService } from '../common/prisma.service';
import { mediaOut, parseArr } from '../common/serialize';
import { StoredFile, StorageService } from '../common/storage.service';
import { idsSchema, ZodPipe } from '../common/validation';
import { ALLOWED_MIME, MAX_FILE_BYTES } from '../config';

const renameSchema = z.object({ name: z.string().trim().min(1).max(120) });

/** FR-3 Upload and FR-9 Content library */
@Controller('businesses/:bid/media')
export class MediaController {
  constructor(
    private prisma: PrismaService,
    private billing: BillingService,
    private storage: StorageService,
  ) {}

  @Get()
  async list(@Biz() b: Business) {
    const [rows, logs] = await Promise.all([
      this.prisma.media.findMany({ where: { businessId: b.id }, orderBy: { createdAt: 'desc' } }),
      this.prisma.log.findMany({ where: { businessId: b.id }, select: { mediaIds: true } }),
    ]);
    const posted = new Set(logs.flatMap((l) => parseArr(l.mediaIds)));
    return rows.map((m) => mediaOut(m, posted.has(m.id)));
  }

  @Post()
  @UseInterceptors(
    FilesInterceptor('files', 50, {
      storage: diskStorage({
        // Staged in the OS temp folder, then uploaded to Cloudinary and deleted.
        destination: (_req, _file, cb) => cb(null, tmpdir()),
        filename: (_req, file, cb) => cb(null, randomUUID() + (ALLOWED_MIME[file.mimetype]?.ext ?? '')),
      }),
      limits: { fileSize: MAX_FILE_BYTES },
      fileFilter: (_req, file, cb) =>
        ALLOWED_MIME[file.mimetype]
          ? cb(null, true)
          : cb(new UnsupportedMediaTypeException(`${file.originalname}: only JPG, PNG, WebP, MP4 and WebM files are allowed`), false),
    }),
  )
  async upload(@Biz() b: Business, @UploadedFiles() files: Express.Multer.File[]) {
    const stored: StoredFile[] = [];
    try {
      if (!files?.length) throw new BadRequestException('Choose at least one file');
      await this.billing.assertCanAddMedia(b.ownerId, files.length);
      for (const f of files) stored.push(await this.storage.upload(f.path, b.id, ALLOWED_MIME[f.mimetype].kind));
      const created = await this.prisma.$transaction(
        files.map((f, i) =>
          this.prisma.media.create({
            data: {
              businessId: b.id,
              kind: ALLOWED_MIME[f.mimetype].kind,
              name: f.originalname.replace(/\.[^.]+$/, '').slice(0, 120) || 'Untitled',
              assetId: stored[i].assetId,
              storage: stored[i].storage,
              url: stored[i].url,
              mime: f.mimetype,
              size: f.size,
            },
          }),
        ),
      );
      return created.map((m) => mediaOut(m));
    } catch (err) {
      // Don't leave files in Cloudinary that no media row points to.
      await this.storage.remove(stored.map((s, i) => ({ ...s, kind: ALLOWED_MIME[files[i].mimetype].kind })));
      throw err;
    } finally {
      await Promise.all((files ?? []).map((f) => unlink(f.path).catch(() => undefined)));
    }
  }

  @Put(':id')
  async rename(@Biz() b: Business, @Param('id') id: string, @Body(new ZodPipe(renameSchema)) body: { name: string }) {
    const m = await this.prisma.media.findFirst({ where: { id, businessId: b.id } });
    if (!m) throw new NotFoundException('Media not found');
    return mediaOut(await this.prisma.media.update({ where: { id }, data: { name: body.name } }));
  }

  /** Bulk delete; removes the items from posts and sequence sets (empty sets are dropped). */
  @Post('delete')
  async remove(@Biz() b: Business, @Body(new ZodPipe(idsSchema)) body: { ids: string[] }) {
    const media = await this.prisma.media.findMany({ where: { businessId: b.id, id: { in: body.ids } } });
    if (!media.length) return { deleted: 0 };
    const gone = new Set(media.map((m) => m.id));
    const [posts, seqs] = await Promise.all([
      this.prisma.post.findMany({ where: { businessId: b.id } }),
      this.prisma.sequence.findMany({ where: { businessId: b.id } }),
    ]);
    const postUpdates = posts
      .filter((p) => parseArr(p.mediaIds).some((id) => gone.has(id)))
      .map((p) =>
        this.prisma.post.update({ where: { id: p.id }, data: { mediaIds: JSON.stringify(parseArr(p.mediaIds).filter((id) => !gone.has(id))) } }),
      );
    const seqUpdates = seqs
      .filter((s) => parseArr<{ mediaIds: string[] }>(s.sets).some((set) => set.mediaIds?.some((id) => gone.has(id))))
      .map((s) => {
        const sets = parseArr<{ mediaIds: string[]; caption: string }>(s.sets)
          .map((set) => ({ ...set, mediaIds: (set.mediaIds ?? []).filter((id) => !gone.has(id)) }))
          .filter((set) => set.mediaIds.length || set.caption?.trim());
        return this.prisma.sequence.update({ where: { id: s.id }, data: { sets: JSON.stringify(sets) } });
      });
    await this.prisma.$transaction([...postUpdates, ...seqUpdates, this.prisma.media.deleteMany({ where: { id: { in: [...gone] } } })]);
    await this.storage.remove(media);
    return { deleted: media.length, postsUpdated: postUpdates.length, sequencesUpdated: seqUpdates.length };
  }
}
