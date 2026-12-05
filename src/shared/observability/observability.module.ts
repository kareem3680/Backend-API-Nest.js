import { Global, Module } from '@nestjs/common';
import { AppMetrics } from './app-metrics.service.js';

@Global()
@Module({
  providers: [AppMetrics],
  exports: [AppMetrics],
})
export class ObservabilityModule {}
