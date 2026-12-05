export interface PushSendResult {
  success: number;
  failed: number;
  /** Tokens the provider reported dead, mapped to their user. */
  invalidTokens: Map<string, string>;
}

export interface UserTokenInfo {
  fcmTokens: string[];
  id: string;
}
