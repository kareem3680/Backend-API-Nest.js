import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { IsAccountEmail, normalizeEmail } from './email.util.js';

class Body {
  @IsAccountEmail()
  email!: string;
}

describe('account emails', () => {
  it('trims and lowercases', () => {
    expect(normalizeEmail('  Ann.Lee@Example.COM ')).toBe(
      'ann.lee@example.com',
    );
  });

  it('normalizes a request field before validating it', () => {
    const body = plainToInstance(Body, { email: ' Ann@Example.com ' });

    expect(body.email).toBe('ann@example.com');
    expect(validateSync(body)).toEqual([]);
  });

  it.each([[42], ['not-an-email'], ['']])('still refuses %j', (email) => {
    const body = plainToInstance(Body, { email });

    expect(validateSync(body)).not.toEqual([]);
  });
});
