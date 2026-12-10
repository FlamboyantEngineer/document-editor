import { describe, expect, it } from 'vitest';
import { cutOffRuns, SUGGEST_ONLY, sweepActions, sweptDocument } from '../../test/command-sweep.js';
import { installEditorDom } from '../../test/editor-dom.js';
import { readRegressionTemplate } from '../../test/stored-fixtures.js';

// Every action a writer who may only suggest is offered, and what they type, paste and drag, run at
// every kind of place of documents that cite their own blocks and fill page headers and footers,
// by writers whose editors are built as the document editor builds them under the document's
// template, its own upkeep and the references' upkeep among their plugins, in rooms seeded with the
// template's page headers and footers (test/command-sweep.ts).

installEditorDom();

const UPKEEP_DOCUMENTS = ['cross-references', 'inline-geometry', 'template-blocks-and-variables'];

describe('actions offered with the editor’s own upkeep', () => {
  it.each(UPKEEP_DOCUMENTS)(
    'DOCE-COLLAB-7.9 DOCE-REFERENCES-1.3 admits or refuses every action of a writer who may only suggest in %s, never cuts them off',
    async (name) => {
      const file = sweptDocument(name);
      const template = readRegressionTemplate(file.template?.id ?? 'regression-base');
      const runs = await sweepActions(file, SUGGEST_ONLY, { template });
      expect(runs.length).toBeGreaterThan(100);
      expect(cutOffRuns(runs)).toEqual([]);
    },
    300_000,
  );
});
