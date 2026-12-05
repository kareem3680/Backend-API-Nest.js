import { ConfigService } from '@nestjs/config';
import { plainToInstance } from 'class-transformer';
import {
  IsEmail,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  validateSync,
} from 'class-validator';

// The same rules as an account created through the API.
export class SuperAdminSeedConfig {
  @IsString()
  @MinLength(3)
  @MaxLength(30)
  name!: string;

  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(5)
  @Matches(/(?=.*[a-zA-Z])(?=.*\d)/)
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
      `Missing or invalid ${invalid.join(', ')}: the password needs at least 5 characters with a letter and a number`,
    );
  }
  return config;
};
