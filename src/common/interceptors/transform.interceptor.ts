import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

const ENVELOPE_STATUSES: unknown[] = ['success', 'fail', 'error'];

interface StandardResponse {
  status?: string;
  message?: string;
  data?: unknown;
}

@Injectable()
export class TransformInterceptor<T> implements NestInterceptor<T, unknown> {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    return next.handle().pipe(
      map((data: unknown) => {
        if (
          data &&
          typeof data === 'object' &&
          'status' in data &&
          ENVELOPE_STATUSES.includes(data.status)
        ) {
          return data;
        }

        const responseData = data as StandardResponse;

        if (
          data &&
          typeof data === 'object' &&
          'message' in data &&
          'data' in data
        ) {
          return {
            status: 'success',
            message: responseData.message,
            data: responseData.data,
          };
        }

        return {
          status: 'success',
          data,
        };
      }),
    );
  }
}
