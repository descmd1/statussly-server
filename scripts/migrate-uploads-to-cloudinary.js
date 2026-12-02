/**
 * One-off: copies media stored on local disk (storage = "local") to Cloudinary
 * and points each row at the Cloudinary copy. Safe to run more than once.
 * Local files are left in place; delete UPLOAD_DIR yourself once you've checked.
 *
 *   npm run media:migrate -w server
 */
process.loadEnvFile?.('.env');
const { PrismaClient } = require('@prisma/client');
const { v2: cloudinary } = require('cloudinary');
const { randomUUID } = require('crypto');
const { existsSync } = require('fs');
const { join, resolve } = require('path');

const UPLOAD_DIR = resolve(process.env.UPLOAD_DIR ?? 'uploads');
cloudinary.config({
  cloud_name: process.env.CLOUD_NAME,
  api_key: process.env.CLOUD_API_KEY,
  api_secret: process.env.CLOUD_SECRET_KEY,
  secure: true,
});

async function main() {
  const prisma = new PrismaClient();
  const rows = await prisma.media.findMany({ where: { storage: 'local' } });
  console.log(`${rows.length} local media item(s) to migrate`);
  let moved = 0;
  let missing = 0;
  for (const m of rows) {
    const path = join(UPLOAD_DIR, m.assetId);
    if (!existsSync(path)) {
      console.warn(`  missing on disk, skipped: ${m.id} (${m.assetId})`);
      missing++;
      continue;
    }
    const res = await cloudinary.uploader.upload(path, {
      folder: `statusly/${m.businessId}`,
      public_id: randomUUID(),
      resource_type: m.kind === 'video' ? 'video' : 'image',
    });
    try {
      await prisma.media.update({ where: { id: m.id }, data: { storage: 'cloudinary', assetId: res.public_id, url: res.secure_url } });
    } catch (err) {
      await cloudinary.uploader.destroy(res.public_id, { resource_type: res.resource_type }).catch(() => undefined);
      throw err;
    }
    console.log(`  ${m.name} -> ${res.secure_url}`);
    moved++;
  }
  console.log(`Done: ${moved} moved, ${missing} missing`);
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
