import { ConfigService } from '@nestjs/config';
import { plainToInstance } from 'class-transformer';
import { IsString, MaxLength, MinLength, validateSync } from 'class-validator';
import {
  IsNewPassword,
  PASSWORD_MIN_LENGTH,
} from '../common/utils/password-policy.util.js';
import { IsAccountEmail } from '../common/utils/email.util.js';
import { isPublishedAdminPassword } from './published-secrets.js';

// The same rules as an account created through the API.
export class SuperAdminSeedConfig {
  @IsString()
  @MinLength(3)
  @MaxLength(30)
  name!: string;

  @IsAccountEmail()
  email!: string;

  @IsNewPassword()
  password!: string;
}

const ENV_KEYS: Record<keyof SuperAdminSeedConfig, string> = {
  name: 'SUPER_ADMIN_NAME',
  email: 'SUPER_ADMIN_EMAIL',
  password: 'SUPER_ADMIN_PASSWORD',
};

export const superAdminSeedConfig = (
  configService: ConfigService,
): SuperAdminSeedConfig => {
  const config = plainToInstance(SuperAdminSeedConfig, {
    name: configService.get<string>(ENV_KEYS.name, 'Super Admin'),
    email: configService.get<string>(ENV_KEYS.email),
    password: configService.get<string>(ENV_KEYS.password),
  });

  // Names only: the values, the password included, never reach the message.
  const invalid = validateSync(config).map(
    (error) => ENV_KEYS[error.property as keyof SuperAdminSeedConfig],
  );
  if (invalid.length > 0) {
    throw new Error(
      `Missing or invalid ${invalid.join(', ')}: the password needs at least ${PASSWORD_MIN_LENGTH} characters with a letter and a number`,
    );
  }
  if (
    configService.get<string>('NODE_ENV') === 'production' &&
    isPublishedAdminPassword(config.password)
  ) {
    throw new Error(
      `${ENV_KEYS.password} is a published example value: choose your own password`,
    );
  }
  return config;
};
