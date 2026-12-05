import { Socket } from 'socket.io';
import type { User } from '../../../modules/identity/entities/user.entity.js';

export interface AuthenticatedSocket extends Socket {
  user?: User | null;
}

export interface SocketErrorPayload {
  message: string;
  statusCode: number;
  timestamp: string;
}
