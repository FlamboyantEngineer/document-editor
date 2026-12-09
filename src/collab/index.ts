export {
  type AwarenessPresenceOptions,
  createAwarenessPresence,
  type PresenceAwareness,
  type PresenceLifecycle,
  type PresenceUser,
} from './awareness.js';
export { readRoomComments, type RoomCommentsOptions, writeRoomComments } from './comment-seed.js';
export { createRoomCommentStore, type RoomCommentStoreOptions } from './comment-store.js';
export {
  type ConnectionGate,
  type ConnectionGateOptions,
  type ConnectionPhase,
  createConnectionGate,
  gateCapabilities,
  getConnectionPhase,
} from './connection.js';
export {
  decodeRoomDocument,
  encodeRoomDocument,
  readRoomDocument,
  type RoomReadOptions,
  type RoomUpdateOptions,
  type RoomWriteOptions,
  updateRoomDocument,
  writeRoomDocument,
} from './convert.js';
export {
  keepRoomDrafts,
  mergeRoomDraft,
  restoreRoomDraft,
  type RoomDraft,
  type RoomDraftMerge,
  type RoomDrafts,
  type RoomDraftsOptions,
} from './offline.js';
export {
  createRoomChangeGuard,
  type RoomChangeGuard,
  type RoomChangeGuardOptions,
  type RoomChangeGuardRequest,
  type RoomPermissions,
} from './room-change-guard.js';
export { createRoomScope, type RoomScope } from './room-scope.js';
export {
  createRoomSync,
  getRoomSync,
  readRoomSyncChange,
  type RoomSync,
  type RoomSyncChange,
  type RoomSyncChangeKind,
  type RoomSyncOptions,
} from './sync.js';
export { createRoomUndo, type RoomUndoOptions } from './undo.js';
