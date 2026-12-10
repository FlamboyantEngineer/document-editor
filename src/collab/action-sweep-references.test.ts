import { describe, expect, it } from 'vitest';
import {
  cutOffRuns,
  EDITOR_SUGGESTING,
  idleActions,
  SUGGEST_ONLY,
  sweepActions,
  SWEPT_DOCUMENTS,
  sweptDocument,
} from '../../test/command-sweep.js';

// Every toolbar item, menu entry, context entry and key at every kind of place of the documents,
// run by a writer behind the room guard (test/command-sweep.ts).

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
});
