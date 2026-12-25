import { IsFcmToken } from '../../../../common/utils/fcm-token.util.js';

export class RegisterPushDeviceDto {
  @IsFcmToken()
  fcmToken!: string;
}
