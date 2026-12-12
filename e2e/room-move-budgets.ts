import type { Budget } from './budgets.js';

// The room typing budget (DOCE-LABS-2.10) once the room holds move records (DOCE-COLLAB-4.9): the
// same target as a room without them, since a keystroke reads only what it changed.

const atMost = (limit: number) => (value: number) => value <= limit;

export const ROOM_MOVE_BUDGETS = {
  latencyRoomSection300: {
    bar: 'Room typing after a move',
    metric:
      'p95 keystroke work, 300 pages after a section break, two editors and a guarded room in one page (ms)',
    target: '≤ 64',
    meets: atMost(64),
  },
  latencyRoomRows300: {
    bar: 'Room typing after a move',
    metric:
      'p95 keystroke work, 300 pages after 32 row moves, two editors and a guarded room in one page (ms)',
    target: '≤ 64',
    meets: atMost(64),
  },
} satisfies Record<string, Budget>;
