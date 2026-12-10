import { describe, expect, it } from 'vitest';
import {
  cutOffRuns,
  SUGGEST_ONLY,
  sweepActions,
  SWEPT_DOCUMENTS,
  sweptDocument,
} from '../../test/command-sweep.js';
import { installEditorDom } from '../../test/editor-dom.js';
import { withPendingSuggestions } from '../../test/sweep-inputs.js';

// Every toolbar item, menu entry, context entry and key, and what a writer types, pastes and drags,
// at every kind of place of the longest swept document, and at the places of another writer's
// pending suggestions in it, run by a writer who may only suggest behind the room guard
// (test/command-sweep.ts). The other kinds of writer meet the shorter documents.

installEditorDom();

describe('actions offered in the numbered blocks document', () => {
  it.each(SWEPT_DOCUMENTS.numbers)(
    'DOCE-COLLAB-7.9 admits or refuses every action of a writer who may only suggest in %s, never cuts them off',
    async (name) => {
      const runs = await sweepActions(sweptDocument(name), SUGGEST_ONLY);
      expect(runs.length).toBeGreaterThan(100);
      expect(cutOffRuns(runs)).toEqual([]);
    },
    300_000,
  );

  it.each(SWEPT_DOCUMENTS.numbers)(
    'DOCE-COLLAB-7.10 admits or refuses every action of a writer who may only suggest at another writer’s pending suggestions in %s, never cuts them off',
    async (name) => {
      const file = withPendingSuggestions(sweptDocument(name));
      const runs = await sweepActions(file, SUGGEST_ONLY, { places: 'suggestions' });
      expect(runs.length).toBeGreaterThan(0);
      expect(cutOffRuns(runs)).toEqual([]);
    },
    300_000,
  );
});
