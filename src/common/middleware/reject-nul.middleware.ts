import {
  BadRequestException,
  Injectable,
  type NestMiddleware,
} from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

// Not recursive: a body may nest deeper than the call stack allows.
const containsNul = (input: unknown): boolean => {
  const pending = [input];
  while (pending.length > 0) {
    const value = pending.pop();
    if (typeof value === 'string') {
      if (value.includes('\0')) {
        return true;
      }
    } else if (value && typeof value === 'object') {
      for (const [key, item] of Object.entries(value)) {
        pending.push(key, item);
      }
    }
  }
  return false;
};

/** Refuses a NUL character anywhere in the path, query or body: PostgreSQL cannot store one. */
@Injectable()
export class RejectNulMiddleware implements NestMiddleware {
  use(request: Request, _response: Response, next: NextFunction): void {
    if (request.originalUrl.includes('%00') || containsNul(request.body)) {
      throw new BadRequestException();
    }
    next();
  }
}
