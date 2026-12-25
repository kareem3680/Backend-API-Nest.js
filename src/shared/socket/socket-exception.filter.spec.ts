import { join } from 'path';
import { Test } from '@nestjs/testing';
import {
  ArgumentsHost,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { I18nModule, I18nService, JsonI18nLoader } from '@nestjs/i18n';
import { WsException } from '@nestjs/websockets';
import { SESSION_ERRORS } from '../../modules/identity/auth/session-validation.js';
import { SocketExceptionFilter } from './socket-exception.filter.js';
import {
  DEFAULT_LOCALE,
  SUPPORTED_LOCALES,
} from '../../i18n/i18n.constants.js';

describe('SocketExceptionFilter', () => {
  let filter: SocketExceptionFilter;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        I18nModule.forRoot({
          defaultLocale: DEFAULT_LOCALE,
          supportedLocales: [...SUPPORTED_LOCALES],
          loader: new JsonI18nLoader({
            path: join(import.meta.dirname, '../../i18n'),
          }),
        }),
      ],
    }).compile();
    await moduleRef.init();
    filter = new SocketExceptionFilter(moduleRef.get(I18nService));
  });

  const send = (exception: unknown, handshake: object = {}) => {
    const client = {
      emit: vi.fn(),
      handshake: { auth: {}, headers: {}, ...handshake },
    };
    const host = {
      getType: () => 'ws',
      switchToWs: () => ({ getClient: () => client }),
    } as unknown as ArgumentsHost;
    filter.catch(exception, host);
    return client.emit.mock.calls[0] as [string, Record<string, unknown>];
  };

  it.each([
    [new BadRequestException('internal detail'), 'BAD_REQUEST', 400],
    [new NotFoundException('internal detail'), 'NOT_FOUND', 404],
  ])(
    'answers %s of a shared service with its own code',
    (error, code, statusCode) => {
      const [, payload] = send(error);

      expect(payload).toMatchObject({ code, statusCode });
      expect(JSON.stringify(payload)).not.toContain('internal detail');
    },
  );

  it('answers an authentication refusal with AUTH_FAILED in English', () => {
    const [event, payload] = send(
      new WsException({
        status: 'error',
        statusCode: 401,
        message: 'Unauthorized',
      }),
    );

    expect(event).toBe('exception');
    expect(payload).toEqual({
      status: 'error',
      code: 'AUTH_FAILED',
      message: 'Authentication failed',
      statusCode: 401,
      timestamp: expect.any(String),
    });
  });

  it('answers a permission refusal with FORBIDDEN in the socket language', () => {
    const [, payload] = send(
      new WsException({
        status: 'error',
        statusCode: 403,
        message: 'Forbidden',
      }),
      { headers: { 'accept-language': 'ar' } },
    );

    expect(payload).toMatchObject({
      code: 'FORBIDDEN',
      statusCode: 403,
      message: 'غير مسموح لك بتنفيذ هذا الإجراء',
    });
  });

  it('keeps a session reason as the message of AUTH_FAILED', () => {
    const [, payload] = send(
      new WsException({
        status: 'error',
        statusCode: 401,
        message: SESSION_ERRORS.DEACTIVATED,
      }),
      { auth: { locale: 'ar' } },
    );

    expect(payload).toMatchObject({
      code: 'AUTH_FAILED',
      message: 'تم تعطيل حسابك. يرجى التواصل مع الدعم.',
    });
  });

  it.each([
    ['an unexpected error', new Error('connection to db:5432 refused')],
    ['a WsException with a raw message', new WsException('internal detail')],
  ])('never sends the text of %s', (_, exception) => {
    const [, payload] = send(exception, { auth: { locale: 'fr' } });

    expect(payload).toMatchObject({
      code: 'INTERNAL_ERROR',
      statusCode: 500,
      message: 'Internal server error',
    });
  });
});
