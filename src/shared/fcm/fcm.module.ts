import { Module, Global } from '@nestjs/common';
import { FcmService } from './fcm.service.js';

@Global()
@Module({
  providers: [FcmService],
  exports: [FcmService],
})
export class FcmModule {}
