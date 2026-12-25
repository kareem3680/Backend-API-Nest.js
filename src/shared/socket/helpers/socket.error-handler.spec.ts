import { join } from 'path';
import { Test } from '@nestjs/testing';
import { I18nModule, I18nService, JsonI18nLoader } from '@nestjs/i18n';
import { Socket } from 'socket.io';
import {
  emitSocketError,
  handshakeError,
  socketErrorPayload,
} from './socket.error-handler.js';
import {
  SOCKET_ERRORS,
  SOCKET_EVENTS,
  type SocketErrorCode,
} from '../constants/socket.constants.js';
import {
  DEFAULT_LOCALE,
  SUPPORTED_LOCALES,
} from '../../../i18n/i18n.constants.js';

const socketWith = (
  handshake: { auth?: Record<string, unknown>; headers?: object } = {},
) =>
  ({
    emit: vi.fn(),
    handshake: { auth: {}, headers: {}, ...handshake },
  }) as unknown as Socket & { emit: ReturnType<typeof vi.fn> };

describe('socket errors', () => {
  let i18n: I18nService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        I18nModule.forRoot({
          defaultLocale: DEFAULT_LOCALE,
          supportedLocales: [...SUPPORTED_LOCALES],
          loader: new JsonI18nLoader({
            path: join(import.meta.dirname, '../../../i18n'),
          }),
        }),
      ],
    }).compile();
    await moduleRef.init();
    i18n = moduleRef.get(I18nService);
  });

  it.each(Object.entries(SOCKET_ERRORS))(
    'emits %s with its status code and English message by default',
    (code, { statusCode, key }) => {
      const socket = socketWith();

      emitSocketError(i18n, socket, code as SocketErrorCode);

      expect(socket.emit).toHaveBeenCalledWith(SOCKET_EVENTS.SOCKET_ERROR, {
        code,
        message: i18n.translate(key, { locale: 'en' }),
        statusCode,
        timestamp: expect.any(String),
      });
    },
  );

  it('uses Accept-Language, regional tags included', () => {
    const payload = socketErrorPayload(
      i18n,
      socketWith({ headers: { 'accept-language': 'ar-EG,en;q=0.5' } }),
      'RATE_LIMIT_EXCEEDED',
    );

    expect(payload).toMatchObject({
      code: 'RATE_LIMIT_EXCEEDED',
      statusCode: 429,
      message: 'عدد الطلبات كبير جدًا، يرجى التمهل',
    });
  });

  it('prefers the handshake auth.locale over Accept-Language', () => {
    const socket = socketWith({
      auth: { locale: 'ar' },
      headers: { 'accept-language': 'en' },
    });

    expect(socketErrorPayload(i18n, socket, 'AUTH_FAILED').message).toBe(
      'فشل التحقق من الهوية',
    );
  });

  it.each([
    ['an unsupported auth.locale', { locale: 'fr' }],
    ['a non-string auth.locale', { locale: ['ar'] }],
    ['a number auth.locale', { locale: 7 }],
  ])('moves on to Accept-Language for %s', (_, auth) => {
    const socket = socketWith({
      auth,
      headers: { 'accept-language': 'ar' },
    });

    expect(socketErrorPayload(i18n, socket, 'AUTH_FAILED').message).toBe(
      'فشل التحقق من الهوية',
    );
  });

  it.each([
    ['no language at all', {}],
    ['unsupported languages only', { 'accept-language': 'fr, de;q=0.8' }],
    ['a malformed header', { 'accept-language': ';;;q=x' }],
  ])('falls back to English for %s', (_, headers) => {
    const socket = socketWith({ auth: { locale: 'xx' }, headers });

    expect(socketErrorPayload(i18n, socket, 'AUTH_REQUIRED').message).toBe(
      'Authentication required',
    );
  });

  it('builds a connect_error with the code in data', () => {
    const error = handshakeError(
      i18n,
      socketWith({ auth: { locale: 'ar' } }),
      'AUTH_REQUIRED',
    );

    expect(error.message).toBe('تسجيل الدخول مطلوب');
    expect(error.data).toEqual({ code: 'AUTH_REQUIRED', statusCode: 401 });
  });
});
