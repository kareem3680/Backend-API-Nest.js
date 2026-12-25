import { SOCKET_ROOM_PREFIXES } from '../constants/socket.constants.js';

export function getUserRoom(userId: string): string {
  return `${SOCKET_ROOM_PREFIXES.USER}${userId}`;
}

/** The sockets of one session version of the user, so ending it spares a newer sign-in. */
export function getSessionRoom(userId: string, sessionVersion: number): string {
  return `${SOCKET_ROOM_PREFIXES.SESSION}${userId}_${sessionVersion}`;
}

export function getRoleRoom(role: string, companyId: string): string {
  return `${SOCKET_ROOM_PREFIXES.ROLE}${role}_${companyId}`;
}
