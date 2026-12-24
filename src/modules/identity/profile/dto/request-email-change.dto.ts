import { IsString } from 'class-validator';
import { IsAccountEmail } from '../../../../common/utils/email.util.js';

export class RequestEmailChangeDto {
  @IsAccountEmail()
  newEmail!: string;

  @IsString()
  currentPassword!: string;
}
