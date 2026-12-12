import { describe, expect, it } from 'vitest';
import { FULL_CAPABILITIES } from '../host/capabilities.js';
import type { RoomState } from '../host/session-adapters.js';
import { createConnectionGate, gateCapabilities, getConnectionPhase } from './connection.js';

const SYNCED: RoomState = {
  status: 'connected',
  access: 'read-write',
  synced: true,
  hasUnconfirmedChanges: false,
  refusal: null,
  roomGeneration: null,
  saveStatus: 'saved',
};

describe('connection phases', () => {
  it('DOCE-COLLAB-5.1 reads the phase from the room connection’s state', () => {
    expect(getConnectionPhase(SYNCED)).toBe('synced');
    expect(getConnectionPhase({ ...SYNCED, status: 'connecting', synced: false })).toBe(
      'connecting',
    );
    expect(getConnectionPhase({ ...SYNCED, access: 'pending', synced: false })).toBe('connecting');
    expect(getConnectionPhase({ ...SYNCED, synced: false })).toBe('connecting');
    expect(getConnectionPhase({ ...SYNCED, status: 'disconnected', synced: false })).toBe(
      'offline',
    );
    expect(getConnectionPhase({ ...SYNCED, access: 'read-only' })).toBe('read-only');
    expect(getConnectionPhase({ ...SYNCED, status: 'disconnected', refusal: 'forbidden' })).toBe(
      'refused',
    );
    expect(
      getConnectionPhase({
        ...SYNCED,
        status: 'disconnected',
        refusal: 'generation',
        roomGeneration: 'g2',
      }),
    ).toBe('generation-mismatch');
  });

  it('DOCE-COLLAB-5.2 edits at once from a cached state, and waits for the first sync without one', () => {
    const fresh = { cached: false, hasSynced: false };
    const cached = { cached: true, hasSynced: false };
    expect(createConnectionGate('connecting', fresh)).toEqual({ editable: false, locked: false });
    expect(createConnectionGate('offline', fresh)).toEqual({ editable: false, locked: false });
    expect(createConnectionGate('connecting', cached)).toEqual({ editable: true, locked: false });
    expect(createConnectionGate('offline', cached)).toEqual({ editable: true, locked: false });
    expect(createConnectionGate('synced', fresh)).toEqual({ editable: true, locked: false });
    // Once synced, the editor holds the room's state: a dropped connection keeps it editable.
    expect(createConnectionGate('offline', { cached: false, hasSynced: true }).editable).toBe(true);
  });

  it('DOCE-COLLAB-5.2 locks every surface when refused or holding another generation', () => {
    const options = { cached: true, hasSynced: true };
    for (const phase of ['refused', 'generation-mismatch'] as const) {
      const gate = createConnectionGate(phase, options);
      expect(gate).toEqual({ editable: false, locked: true });
      expect(gateCapabilities(FULL_CAPABILITIES, gate)).toEqual({
        ...FULL_CAPABILITIES,
        edit: false,
        suggest: false,
        decide: false,
        saveVersion: false,
        comment: false,
      });
    }
  });

  it('DOCE-COLLAB-5.2 keeps comments while only content changes wait', () => {
    const gate = createConnectionGate('read-only', { cached: false, hasSynced: true });
    expect(gateCapabilities(FULL_CAPABILITIES, gate)).toMatchObject({
      edit: false,
      suggest: false,
      comment: true,
      history: true,
    });
    const synced = createConnectionGate('synced', { cached: false, hasSynced: true });
    expect(gateCapabilities(FULL_CAPABILITIES, synced)).toBe(FULL_CAPABILITIES);
  });
});

it('DOCE-COLLAB-5.2 keeps the last confirmed role until the room grants a new one', () => {
  for (const phase of ['connecting', 'offline'] as const) {
    for (const cached of [true, false]) {
      const known = { cached, hasSynced: !cached };
      expect(createConnectionGate(phase, { ...known, access: 'read-only' })).toEqual({
        editable: false,
        locked: false,
      });
      expect(createConnectionGate(phase, { ...known, access: 'read-write' }).editable).toBe(true);
    }
  }
  expect(
    createConnectionGate('synced', { cached: true, hasSynced: true, access: 'read-only' }).editable,
  ).toBe(true);
});
