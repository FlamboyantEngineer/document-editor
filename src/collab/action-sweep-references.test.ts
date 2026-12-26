import { describe, expect, it } from 'vitest';
import {
  cutOffRuns,
  EDITOR_SUGGESTING,
  idleActions,
  SUGGEST_ONLY,
  sweepActions,
  SWEPT_DOCUMENTS,
  sweptDocument,
  writersAtSuggestions,
} from '../../test/command-sweep.js';
import { installEditorDom } from '../../test/editor-dom.js';
import { withPendingSuggestions } from '../../test/sweep-inputs.js';

// Every toolbar item, menu entry, context entry and key, and what a writer types, pastes and drags,
// at every kind of place of the documents, run by a writer behind the room guard; and the same at
// the places of another writer's pending suggestions, by each kind of writer (test/command-sweep.ts).

installEditorDom();

describe('actions offered in the references documents', () => {
  it.each(SWEPT_DOCUMENTS.references)(
    'DOCE-COLLAB-7.9 admits or refuses every action of a writer who may only suggest in %s, never cuts them off',
    async (name) => {
      const runs = await sweepActions(sweptDocument(name), SUGGEST_ONLY);
      expect(runs.length).toBeGreaterThan(100);
      expect(cutOffRuns(runs)).toEqual([]);
    },
    120_000,
  );

  it.each(SWEPT_DOCUMENTS.references)(
    'DOCE-SUGGESTIONS-1.18 offers an editor who suggests in %s only actions that act at one place at least',
    async (name) => {
      const runs = await sweepActions(sweptDocument(name), EDITOR_SUGGESTING, { keys: false });
      expect(runs.some((run) => run.changed)).toBe(true);
      expect(idleActions(runs)).toEqual([]);
    },
    120_000,
  );

  it.each(SWEPT_DOCUMENTS.references)(
    'DOCE-COLLAB-7.10 DOCE-SUGGESTIONS-1.19 admits or refuses every action of two kinds of writer at another writer’s pending suggestions in %s, never cuts them off',
    async (name) => {
      const file = withPendingSuggestions(sweptDocument(name));
      for (const [writer, rights] of writersAtSuggestions(name)) {
        const runs = await sweepActions(file, rights, { places: 'suggestions' });
        expect(runs.length, writer).toBeGreaterThan(0);
        expect(cutOffRuns(runs), writer).toEqual([]);
      }
    },
    600_000,
  );
});
