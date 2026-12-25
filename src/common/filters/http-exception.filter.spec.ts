import { BadRequestException, type ArgumentsHost } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { I18nService } from '@nestjs/i18n';
import { HttpExceptionFilter } from './http-exception.filter.js';

describe('HttpExceptionFilter', () => {
  const json = vi.fn();
  let output: ReturnType<typeof vi.spyOn>;

  const handle = (exception: unknown) => {
    const filter = new HttpExceptionFilter(
      { get: () => 'production' } as unknown as ConfigService,
      {
        defaultLocale: 'en',
        matchLocale: () => undefined,
        translate: (key: string) => key,
      } as unknown as I18nService,
    );
    const response = { status: () => ({ json }) };
    filter.catch(exception, {
      switchToHttp: () => ({
        getResponse: () => response,
        getRequest: () => ({ method: 'POST', url: '/x?q=1', headers: {} }),
      }),
    } as unknown as ArgumentsHost);
    return {
      body: json.mock.lastCall![0] as { message: string },
      logged: output.mock.calls.flat().map(String).join('\n'),
    };
  };

  beforeEach(() => {
    output = vi
      .spyOn(
        (console as unknown as { _stdout: NodeJS.WriteStream })._stdout,
        'write',
      )
      .mockReturnValue(true);
  });
  afterEach(() => vi.restoreAllMocks());

  it('answers with an email the client sent, but keeps it out of the logs', () => {
    const message = 'Company with email "info@acme.example" already exists';

    const { body, logged } = handle(new BadRequestException(message));

    expect(body.message).toBe(message);
    expect(logged).toContain('Company with email "[email]" already exists');
    expect(logged).not.toContain('acme.example');
  });

  it('neither answers nor logs the body quoted by a JSON syntax error', () => {
    const syntaxError = (() => {
      try {
        return JSON.parse('{"password":hunter2}') as Error;
      } catch (error) {
        return error as Error;
      }
    })();
    expect(syntaxError.message).toContain('hunter2');

    const { body, logged } = handle(
      new BadRequestException(syntaxError.message),
    );

    expect(body.message).toBe('errors.http.badRequest');
    expect(logged).toContain('400 - Bad Request');
    expect(logged).not.toContain('hunter2');
  });
});
