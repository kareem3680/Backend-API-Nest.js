import { SOCKET_ROOM_PREFIXES } from '../constants/socket.constants.js';

export function getUserRoom(userId: string): string {
  return `${SOCKET_ROOM_PREFIXES.USER}${userId}`;
}

export function getRoleRoom(role: string, companyId: string): string {
  return `${SOCKET_ROOM_PREFIXES.ROLE}${role}_${companyId}`;
}
