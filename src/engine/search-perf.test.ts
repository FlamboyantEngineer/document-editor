// @vitest-environment node
// Replace all's timing budget (DOCE-SEARCH-1.3), run alone with the other budgets
// (`npm run test:guard-budgets`), so no other test file competes for the processor while it is
// measured.
import type { EditorState, Transaction } from 'prosemirror-state';
import { expect, it } from 'vitest';
import { longDocument } from '../../labs/src/stress/stress-documents.js';
import { calibrate, roundedReadings, runnerFactor } from '../../test/runner-speed.js';
import { createMemoryHost } from '../host/memory-host.js';
import { readDocumentFile } from '../model/format/document-format-convert.js';
import { writeDocumentFile } from '../model/format/document-format-write.js';
import { createDocumentSchema } from '../model/schema/document-schema.js';
import { createDocumentSession } from '../session/document-session.js';
import { withElementIds } from './element-ids.js';
import { createSearch, replaceAllMatches, searchState, setSearch } from './search.js';

// The reference runner's budgets for one replace all: applying its change with every plugin of a
// session's state, and the whole command with building the change, whose one step per match
// ProseMirror makes in time that grows with the document.
const APPLY_BUDGET_MS = 300;
const BUDGET_MS = 450;

// The state after a command, with what the plugins append to its transaction, the time taken in
// all and the time applying its change took.
function timed(
  state: EditorState,
  command: (state: EditorState, dispatch: (tr: Transaction) => void) => boolean,
) {
  let next = state;
  let applying = 0;
  const started = performance.now();
  command(state, (tr) => {
    const applied = performance.now();
    next = state.applyTransaction(tr).state;
    applying = performance.now() - applied;
  });
  return { next, elapsed: performance.now() - started, applying };
}

it('DOCE-SEARCH-1.3 replaces 5,000 matches of a long document in one change within the budget', async ({
  annotate,
}) => {
  const readings = [calibrate()];
  const { doc } = readDocumentFile(longDocument(60), createDocumentSchema());
  const content = writeDocumentFile(withElementIds(doc));
  const host = createMemoryHost({ documents: [{ id: 'doc', content }] });
  const session = createDocumentSession({ host, documentId: 'doc', mode: 'store' });
  expect(await session.ready).toBe(true);
  const opened = session.document.get()?.state;
  if (!opened) throw new Error('The session has no document.');
  session.close();
  const withSearch = opened.reconfigure({ plugins: [...opened.plugins, createSearch()] });
  const found = timed(withSearch, setSearch('the', { caseSensitive: true })).next;
  const matches = searchState(found)?.list.length ?? 0;
  expect(matches).toBeGreaterThan(5000);
  let best = Infinity;
  let bestApply = Infinity;
  let replaced = found;
  for (let sample = 0; sample < 5; sample += 1) {
    const run = timed(found, replaceAllMatches('THE'));
    best = Math.min(best, run.elapsed);
    bestApply = Math.min(bestApply, run.applying);
    replaced = run.next;
  }
  readings.push(calibrate());
  const factor = runnerFactor(readings);
  await annotate(
    JSON.stringify({
      matches,
      bestMs: Math.round(best),
      bestApplyMs: Math.round(bestApply),
      calibrationMs: roundedReadings(readings),
      factor: Number(factor.toFixed(2)),
      budgetMs: Math.round(BUDGET_MS * factor),
      applyBudgetMs: Math.round(APPLY_BUDGET_MS * factor),
    }),
  );
  expect(searchState(replaced)?.list.length).toBe(0);
  expect(bestApply).toBeLessThan(APPLY_BUDGET_MS * factor);
  expect(best).toBeLessThan(BUDGET_MS * factor);
}, 120_000);
