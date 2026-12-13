import type { DocumentSession } from '../../session/document-session.js';
import { createRoomSession, type RoomSessionOptions } from '../../session/room-session.js';
import { useSession } from './document-session.js';

/** Opens a shared room again when its host, document id or field changes (DOCE-SESSION-1.6). */
export function useRoomSession(options: RoomSessionOptions): DocumentSession | null {
  return useSession(options, createRoomSession, options.fieldKey);
}
