export type JwtTokenType = 'access' | 'refresh';

export interface JwtPayload {
  userId: string;
  companyId?: string | null;
  role: string;
  type?: JwtTokenType;
  iat?: number;
}
