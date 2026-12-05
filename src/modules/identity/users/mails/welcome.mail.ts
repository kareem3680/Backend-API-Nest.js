import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Mailable } from '@nestjs/mail';
import { emailConfig } from '../../../../config/email.config.js';

export interface WelcomeMailData {
  name: string;
}

@Injectable()
export class WelcomeMail implements Mailable<WelcomeMailData> {
  private readonly brand: string;

  constructor(configService: ConfigService) {
    this.brand = emailConfig(configService).brand;
  }

  render({ name }: WelcomeMailData) {
    return {
      subject: `Welcome to ${this.brand}!`,
      template: 'welcome',
      context: { brand: this.brand, name },
    };
  }
}
