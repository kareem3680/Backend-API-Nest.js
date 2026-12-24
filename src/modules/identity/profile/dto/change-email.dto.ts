import { IsVerificationToken } from '../../../../common/utils/verification-token.util.js';

export class ChangeEmailDto {
  @IsVerificationToken()
  verificationToken!: string;
}
