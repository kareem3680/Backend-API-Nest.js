import type {
  PushSendResult,
  UserTokenInfo,
} from './interfaces/push.interface.js';

/** Sends push notifications to users' devices. */
export abstract class PushSender {
  /** False when the provider has no credentials: nothing would be sent. */
  abstract isEnabled(): boolean;

  abstract sendToUsers(
    users: UserTokenInfo[],
    title: string,
    body: string,
    data?: Record<string, string>,
  ): Promise<PushSendResult>;
}
