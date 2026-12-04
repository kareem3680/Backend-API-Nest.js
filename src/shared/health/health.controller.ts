import { Controller, Get, VERSION_NEUTRAL } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { SkipThrottle } from '@nestjs/throttler';
import {
  HealthCheck,
  HealthCheckService,
  HealthIndicatorService,
  type HealthCheckResult,
  TypeOrmHealthIndicator,
} from '@nestjs/terminus';
import { CacheService } from '../cache/cache.service.js';

export interface HealthStatus {
  status: HealthCheckResult['status'];
  checks: Record<string, string>;
}

// Probes are public, so only each check's status is returned; failure messages stay in the server log.
const summarize = ({ status, details }: HealthCheckResult): HealthStatus => ({
  status,
  checks: Object.fromEntries(
    Object.entries(details).map(([key, result]) => [key, result.status]),
  ),
});

@Public()
@SkipThrottle()
@Controller({ version: VERSION_NEUTRAL })
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly indicators: HealthIndicatorService,
    private readonly database: TypeOrmHealthIndicator,
    private readonly cache: CacheService,
  ) {}

  @Get('health')
  @HealthCheck()
  async live(): Promise<HealthStatus> {
    return summarize(await this.health.check([]));
  }

  @Get('ready')
  @HealthCheck()
  async ready(): Promise<HealthStatus> {
    return summarize(
      await this.health.check([
        () => this.database.pingCheck('database').withTimeout('1s'),
        // Redis is only a cache: requests still work without it, more slowly.
        () =>
          this.indicators
            .check('cache')
            .attempt(() => this.cache.ping())
            .withTimeout('1s')
            .degradedOnFailure(),
      ]),
    );
  }
}
