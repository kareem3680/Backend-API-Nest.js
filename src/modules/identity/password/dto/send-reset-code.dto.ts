import { IsAccountEmail } from '../../../../common/utils/email.util.js';

export class SendResetCodeDto {
  @IsAccountEmail()
  email!: string;
}
