import { describe, expect, it, vi } from 'vitest';
import type { RoomState } from '../host/session-adapters.js';
import { firstSync, roomRefusal, roomSavePhase } from './room-status.js';

const CONNECTED: RoomState = {
  status: 'connected',
  access: 'read-write',
  synced: true,
  hasUnconfirmedChanges: false,
  refusal: null,
  roomGeneration: null,
  saveStatus: null,
};

describe('roomSavePhase', () => {
  it('DOCE-SESSION-3.3 reads the save phase from the room connection’s state', () => {
    expect(roomSavePhase(null)).toBe('idle');
    expect(roomSavePhase(CONNECTED)).toBe('idle');
    expect(roomSavePhase({ ...CONNECTED, status: 'disconnected' })).toBe('offline');
    expect(roomSavePhase({ ...CONNECTED, hasUnconfirmedChanges: true })).toBe('saving');
    expect(roomSavePhase({ ...CONNECTED, saveStatus: 'retrying' })).toBe('saving');
    expect(roomSavePhase({ ...CONNECTED, saveStatus: 'unsaved' })).toBe('dirty');
    expect(roomSavePhase({ ...CONNECTED, saveStatus: 'saved' })).toBe('saved');
  });

  it('DOCE-SESSION-3.3 reports a refusal, and a room of another generation as a conflict', () => {
    expect(roomRefusal(CONNECTED)).toBeNull();
    expect(roomRefusal({ ...CONNECTED, refusal: 'forbidden' })).toEqual({
      kind: 'denied',
      message: 'forbidden',
    });
    expect(roomRefusal({ ...CONNECTED, refusal: 'generation', roomGeneration: 'g2' })).toEqual({
      kind: 'conflict',
      message: 'generation',
    });
  });
});

const ABORTED = { kind: 'unavailable', message: 'Closed.' } as const;
// A connection not synced yet, which tells its listener `next` while it subscribes, or later.
const connection = (next: RoomState, immediate: boolean) => {
  const stop = vi.fn();
  let listener: ((state: RoomState) => void) | null = null;
  return {
    stop,
    tell: () => listener?.(next),
    getState: () => ({ ...CONNECTED, synced: false }),
    subscribe: (onState: (state: RoomState) => void) => {
      listener = onState;
      if (immediate) onState(next);
      return stop;
    },
  };
};

describe('firstSync', () => {
  it.each([true, false])(
    'DOCE-SESSION-3.7 waits for the first sync and releases its subscription once, the state told while subscribing (%s)',
    async (immediate) => {
      const room = connection(CONNECTED, immediate);
      const synced = firstSync(room, new AbortController().signal, ABORTED);
      if (!immediate) room.tell();
      expect(await synced).toBeNull();
      expect(room.stop).toHaveBeenCalledTimes(1);
    },
  );

  it('DOCE-SESSION-3.7 answers the room’s refusal, or the abort', async () => {
    const refused = connection({ ...CONNECTED, synced: false, refusal: 'forbidden' }, false);
    const answer = firstSync(refused, new AbortController().signal, ABORTED);
    refused.tell();
    expect(await answer).toEqual({ kind: 'denied', message: 'forbidden' });
    const controller = new AbortController();
    const waiting = connection(CONNECTED, false);
    const aborted = firstSync(waiting, controller.signal, ABORTED);
    controller.abort();
    expect(await aborted).toBe(ABORTED);
    expect(waiting.stop).toHaveBeenCalledTimes(1);
  });
});
