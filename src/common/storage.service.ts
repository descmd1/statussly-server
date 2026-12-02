import { Injectable, Logger, PayloadTooLargeException, ServiceUnavailableException } from '@nestjs/common';
import type { Media } from '@prisma/client';
import { v2 as cloudinary } from 'cloudinary';
import { randomUUID } from 'crypto';
import { unlink } from 'fs/promises';
import { join } from 'path';
import { CLOUDINARY, UPLOAD_DIR } from '../config';

export interface StoredFile {
  storage: 'cloudinary';
  assetId: string; // Cloudinary public_id
  url: string;
}

/** Media storage on Cloudinary. Older rows with storage = local are still served and deleted from UPLOAD_DIR. */
@Injectable()
export class StorageService {
  private log = new Logger('Storage');
  private configured = !!(CLOUDINARY.cloudName && CLOUDINARY.apiKey && CLOUDINARY.apiSecret);

  constructor() {
    if (this.configured) {
      cloudinary.config({ cloud_name: CLOUDINARY.cloudName, api_key: CLOUDINARY.apiKey, api_secret: CLOUDINARY.apiSecret, secure: true });
    } else {
      this.log.warn('CLOUD_NAME, CLOUD_API_KEY or CLOUD_SECRET_KEY is not set; uploads will fail');
    }
  }

  /** Uploads a file from local disk to Cloudinary, in a folder per business. */
  async upload(path: string, businessId: string, kind: 'image' | 'video'): Promise<StoredFile> {
    if (!this.configured) throw new ServiceUnavailableException('Media storage is not configured');
    try {
      const res = await cloudinary.uploader.upload(path, {
        folder: `statusly/${businessId}`,
        public_id: randomUUID(),
        resource_type: kind,
        overwrite: false,
      });
      return { storage: 'cloudinary', assetId: res.public_id, url: res.secure_url };
    } catch (err) {
      const e = err as { message?: string; http_code?: number; error?: { message?: string; http_code?: number } };
      const message = e.error?.message ?? e.message ?? String(err);
      if (/file size too large/i.test(message)) throw new PayloadTooLargeException('A file is too large for media storage.');
      this.log.error(`Cloudinary upload failed: ${message}`);
      throw new ServiceUnavailableException('Upload failed. Please try again.');
    }
  }

  /** Deletes stored files. Never throws: a failed delete only leaves an orphaned file. */
  async remove(items: Pick<Media, 'storage' | 'assetId' | 'kind'>[]) {
    await Promise.all(
      items.map(async (m) => {
        try {
          if (m.storage === 'cloudinary') {
            await cloudinary.uploader.destroy(m.assetId, { resource_type: m.kind === 'video' ? 'video' : 'image', invalidate: true });
          } else {
            await unlink(join(UPLOAD_DIR, m.assetId));
          }
        } catch (err) {
          this.log.warn(`Could not delete ${m.storage} file ${m.assetId}: ${(err as Error)?.message ?? err}`);
        }
      }),
    );
  }
}
