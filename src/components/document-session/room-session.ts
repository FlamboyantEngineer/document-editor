import type { DocumentSession } from '../../session/document-session.js';
import { createRoomSession, type RoomSessionOptions } from '../../session/room-session.js';
import { useSession } from './document-session.js';

/** Opens a shared room for as long as the component shows it (DOCE-SESSION-3.1). */
export function useRoomSession(options: RoomSessionOptions): DocumentSession | null {
  return useSession(options, createRoomSession);
}
