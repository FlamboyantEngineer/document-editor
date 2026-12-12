// Shared sessions require both room peers. Store-only applications never import this entry.
export { createRoomSession, type RoomSessionOptions } from '../../../session/room-session.js';
export { useRoomSession } from '../room-session.js';
