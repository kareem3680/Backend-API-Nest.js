import { Socket } from 'socket.io';
import type { User } from '../../../modules/identity/entities/user.entity.js';
import type { SocketErrorCode } from '../constants/socket.constants.js';

export interface AuthenticatedSocket extends Socket {
  user?: User | null;
}

export interface SocketErrorPayload {
  code: SocketErrorCode;
  message: string;
  statusCode: number;
  timestamp: string;
}
