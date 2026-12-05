import { ConfigService } from '@nestjs/config';

export interface FcmConfig {
  projectId: string;
  privateKey: string;
  clientEmail: string;
}

export const fcmConfig = (configService: ConfigService): FcmConfig => ({
  projectId: configService.get<string>('FIREBASE_PROJECT_ID', ''),
  // A key kept on one line in .env carries its line breaks as the two characters \n.
  privateKey: configService
    .get<string>('FIREBASE_PRIVATE_KEY', '')
    .replace(/\\n/g, '\n'),
  clientEmail: configService.get<string>('FIREBASE_CLIENT_EMAIL', ''),
});
