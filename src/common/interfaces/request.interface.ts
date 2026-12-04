import { Request as ExpressRequest } from 'express';
import type { User } from '../../modules/identity/entities/user.entity.js';

export interface Request extends ExpressRequest {
  user?: User;
  cleanedQuery?: Record<string, unknown>;
}
