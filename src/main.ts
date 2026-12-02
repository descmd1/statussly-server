import './env';
import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { existsSync, mkdirSync } from 'fs';
import { join, resolve } from 'path';
import { AppModule } from './app.module';
import { ErrorsFilter } from './common/errors.filter';
import { UPLOAD_DIR } from './config';

async function bootstrap() {
  const log = new Logger('Statusly');
  for (const name of ['JWT_SECRET', 'JWT_REFRESH_SECRET']) {
    const value = process.env[name];
    if (!value || value === 'change-me') {
      if (process.env.NODE_ENV === 'production') throw new Error(`Set ${name} before running in production`);
      log.warn(`${name} is not set; using an insecure development secret`);
    }
  }
  if (process.env.JWT_SECRET && process.env.JWT_SECRET === process.env.JWT_REFRESH_SECRET) {
    throw new Error('JWT_SECRET and JWT_REFRESH_SECRET must be different');
  }

  // rawBody lets the Paystack webhook check its signature against the exact bytes sent.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
  app.setGlobalPrefix('api');
  app.useGlobalFilters(new ErrorsFilter(app.get(HttpAdapterHost).httpAdapter));

  // Uploaded media. File names are random UUIDs, so URLs are unguessable.
  if (!existsSync(UPLOAD_DIR)) mkdirSync(UPLOAD_DIR, { recursive: true });
  app.useStaticAssets(UPLOAD_DIR, { prefix: '/files/', maxAge: '30d', immutable: true });

  // In production, serve the built web app from the same origin.
  const webDist = resolve(__dirname, '../../web/dist');
  if (existsSync(webDist)) {
    app.useStaticAssets(webDist, { index: false });
    const index = join(webDist, 'index.html');
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.method === 'GET' && !req.path.startsWith('/api') && !req.path.startsWith('/files')) return res.sendFile(index);
      next();
    });
  }

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
  log.log(`API listening on http://localhost:${port}/api`);
}

bootstrap();
