import { ArgumentsHost, Catch, HttpException } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';

/** Turns "disk full" into a clear 507 error for uploads (FR-3). */
@Catch()
export class ErrorsFilter extends BaseExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const code = (exception as { code?: string } | null)?.code;
    if (code === 'ENOSPC') {
      return super.catch(new HttpException('Storage is full. Delete unused media and try again.', 507), host);
    }
    return super.catch(exception, host);
  }
}
