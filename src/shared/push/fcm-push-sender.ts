import { Inject, Injectable } from '@nestjs/common';
import type { Messaging } from 'firebase-admin/messaging';
import {
  FCM_BATCH_SIZE,
  FCM_INVALID_TOKEN_ERRORS,
  FCM_MESSAGING,
} from './constants/fcm.constants.js';
import { PushSender } from './push-sender.js';
import type {
  PushSendResult,
  UserTokenInfo,
} from './interfaces/push.interface.js';
import { LoggerService } from '../../common/utils/logger.util.js';

@Injectable()
export class FcmPushSender extends PushSender {
  private readonly logger = new LoggerService('FcmPushSender');

  constructor(
    @Inject(FCM_MESSAGING) private readonly messaging: Messaging | null,
  ) {
    super();
  }

  isEnabled(): boolean {
    return this.messaging !== null;
  }

  async sendToUsers(
    users: UserTokenInfo[],
    title: string,
    body: string,
    data: Record<string, string> = {},
  ): Promise<PushSendResult> {
    const tokenUsers = new Map<string, string>();
    for (const user of users) {
      for (const token of user.fcmTokens) {
        tokenUsers.set(token, user.id);
      }
    }
    const tokens = [...tokenUsers.keys()];

    const result: PushSendResult = {
      success: 0,
      failed: 0,
      invalidTokens: new Map(),
    };
    if (!this.messaging || tokens.length === 0) {
      return result;
    }

    for (let i = 0; i < tokens.length; i += FCM_BATCH_SIZE) {
      const batch = tokens.slice(i, i + FCM_BATCH_SIZE);
      try {
        const response = await this.messaging.sendEachForMulticast({
          notification: { title, body },
          data,
          tokens: batch,
        });
        result.success += response.successCount;
        result.failed += response.failureCount;
        response.responses.forEach((sent, index) => {
          if (
            !sent.success &&
            FCM_INVALID_TOKEN_ERRORS.includes(sent.error?.code ?? '')
          ) {
            result.invalidTokens.set(
              batch[index],
              tokenUsers.get(batch[index])!,
            );
          }
        });
      } catch (error) {
        result.failed += batch.length;
        this.logger.error('FCM batch send failed', {
          stack: (error as Error).stack,
        });
      }
    }

    return result;
  }
}
