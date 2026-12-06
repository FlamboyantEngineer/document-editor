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
  documentToYjs,
  readRoomDocument,
  type RoomReadOptions,
  type RoomUpdateOptions,
  type RoomWriteOptions,
  updateRoomDocument,
  writeRoomDocument,
  yjsToDocument,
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
  type RoomGuardRequest,
  type RoomPermissions,
} from './room-change-guard.js';
export {
  createRoomChangeWatch,
  type RoomChange,
  type RoomChangeActor,
  type RoomChangeOptions,
  type RoomChangePermission,
  type RoomChangeWatch,
} from './room-changes.js';
export { createRoomScope, type RoomScope } from './room-scope.js';
export {
  type CollabChange,
  type CollabChangeKind,
  type CollabSync,
  type CollabSyncOptions,
  createCollabSync,
  getCollabSync,
  readCollabChange,
} from './sync.js';
export { type CollabUndoOptions, createCollabUndo } from './undo.js';
