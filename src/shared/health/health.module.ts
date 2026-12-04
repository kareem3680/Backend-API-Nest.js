import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { HealthController } from './health.controller.js';

@Module({
  imports: [
    // On SIGTERM the probes answer 503 this long before shutdown, so traffic is drained first.
    TerminusModule.forRoot({ gracefulShutdownTimeoutMs: 3000 }),
  ],
  controllers: [HealthController],
})
export class HealthModule {}
