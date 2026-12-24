import { plainToInstance } from 'class-transformer';
import {
  IsByteLength,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  MinLength,
  ValidateIf,
  validateSync,
} from 'class-validator';

const BOOLEAN_FLAGS = ['true', 'false'];
const LOG_LEVELS = [
  'error',
  'warn',
  'info',
  'http',
  'verbose',
  'debug',
  'silly',
];

// An empty value means "not set" for these; the readers fall back to their defaults.
const IsOptionalOrEmpty = () =>
  ValidateIf((_, value) => value !== undefined && value !== '');

// Formats the readers do not check themselves. Durations, MAIL_TRANSPORT, TRUST_PROXY and TLS
// parameters in DATABASE_URL are checked where they are read.
export class EnvironmentVariables {
  @IsOptional()
  @IsIn(['development', 'production', 'test'])
  NODE_ENV?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  PORT?: number;

  @IsOptionalOrEmpty()
  @Matches(/^postgres(ql)?:\/\//)
  DATABASE_URL?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  DB_PORT?: number;

  @IsOptional()
  @IsIn(BOOLEAN_FLAGS)
  DB_SSL?: string;

  @IsOptional()
  @IsIn(BOOLEAN_FLAGS)
  DB_MIGRATIONS_RUN?: string;

  @IsOptionalOrEmpty()
  @Matches(/^rediss?:\/\//)
  REDIS_URL?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  REDIS_CONNECT_TIMEOUT?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  CACHE_TTL?: number;

  @IsString()
  @IsNotEmpty()
  @MinLength(32)
  JWT_SECRET!: string;

  @IsString()
  @IsNotEmpty()
  // Bytes, as the HMAC key is measured in otp.config.ts.
  @IsByteLength(32)
  OTP_HMAC_SECRET!: string;

  @IsOptionalOrEmpty()
  @Matches(/^smtps?:\/\//)
  SMTP_URL?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  THROTTLE_TTL?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  THROTTLE_LIMIT?: number;

  @IsOptional()
  @IsIn(LOG_LEVELS)
  LOG_LEVEL?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  SOCKET_RATE_LIMIT_WINDOW_MS?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  SOCKET_RATE_LIMIT_MAX_COUNT?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  SOCKET_RATE_LIMITER_CLEANUP_MS?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  SOCKET_RATE_LIMITER_TTL_MS?: number;
}

export const validateEnv = (
  config: Record<string, unknown>,
): Record<string, unknown> => {
  const converted = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });
  const errors = validateSync(converted);
  if (errors.length > 0) {
    // Constraint messages name the variable and the rule, never the value: secrets stay out of logs.
    const messages = errors.flatMap((error) =>
      Object.values(error.constraints ?? {}),
    );
    throw new Error(`Invalid environment:\n- ${messages.join('\n- ')}`);
  }
  // The readers expect the raw strings (for example DB_SSL === 'true'), so the input is served unchanged.
  return config;
};
