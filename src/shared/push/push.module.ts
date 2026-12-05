import { Global, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getMessaging, type Messaging } from 'firebase-admin/messaging';
import { fcmConfig } from '../../config/fcm.config.js';
import { FCM_MESSAGING } from './constants/fcm.constants.js';
import { FcmPushSender } from './fcm-push-sender.js';
import { PushSender } from './push-sender.js';
import { LoggerService } from '../../common/utils/logger.util.js';

const createMessaging = (configService: ConfigService): Messaging | null => {
  const logger = new LoggerService('PushModule');
  const config = fcmConfig(configService);
  if (!config.projectId || !config.clientEmail || !config.privateKey) {
    logger.warn('Firebase credentials incomplete, push notifications disabled');
    return null;
  }

  try {
    const app =
      getApps()[0] ??
      initializeApp({
        credential: cert({
          projectId: config.projectId,
          clientEmail: config.clientEmail,
          privateKey: config.privateKey,
        }),
      });
    return getMessaging(app);
  } catch (error) {
    logger.error('Failed to initialize Firebase Admin SDK', {
      stack: (error as Error).stack,
    });
    return null;
  }
};

@Global()
@Module({
  imports: [ConfigModule],
  providers: [
    {
      provide: FCM_MESSAGING,
      inject: [ConfigService],
      useFactory: createMessaging,
    },
    { provide: PushSender, useClass: FcmPushSender },
  ],
  exports: [PushSender],
})
export class PushModule {}
