import { type ChromeRenders, measureChromeRenders, SIZE } from './budgets.js';
import { expect, test } from './fixtures.js';

// React's work per key around the pages (specs/LABS.md DOCE-LABS-2.8), counted, not timed, so it
// holds on any machine: on the scale lab's 300 pages with its toolbar and status bar, and with a
// host's chrome (menubar, find bar, two side panels). The ceilings are the counts `dev` measured;
// each change that lowers a count lowers its ceiling in the same pull request.

test.describe.configure({ timeout: 240_000 });

/**
 * The most commits, components drawn and context values changed per letter typed in a word. Set on
 * 29 November 2026 from three runs on `dev` (stress 2.65 to 2.8 commits, 137 to 145 drawn, 28 to 30
 * contexts; host 5.35 to 5.75, 995 to 1016, 199 to 208), about a tenth above the highest: the
 * scroll frame's empty commit comes on about half the keys, not on each.
 */
const CEILINGS = {
  stress: { commits: 3.1, drawn: 160, contexts: 33 },
  host: { commits: 6.3, drawn: 1100, contexts: 225 },
} as const;

function record(name: string, renders: ChromeRenders) {
  const top = renders.byName
    .slice(0, 8)
    .map(([component, count]) => `${component} ${String(count)}`)
    .join(', ');
  test.info().annotations.push({
    type: name,
    description: `${String(renders.commits)} commits, ${String(renders.drawn)} drawn, ${String(renders.contexts)} contexts per key (${top})`,
  });
}

for (const [variant, chrome] of [
  ['stress', undefined],
  ['host', 'host'],
] as const) {
  test(`DOCE-LABS-2.8 counts React's work per key on 300 pages with the ${variant === 'host' ? "host's chrome" : 'toolbar and status bar'}`, async ({
    lab,
    page,
  }) => {
    const { letters, wordEnd, pageAdded, inHeading } = await measureChromeRenders(
      lab,
      page,
      SIZE.pages300,
      chrome,
    );
    record('letter inside a word', letters);
    record('space ending a word (recorded)', wordEnd);
    record('Enter adding a page (recorded)', pageAdded);
    record('letter in a heading (recorded)', inHeading);
    const ceiling = CEILINGS[variant];
    expect(letters.commits, 'commits per letter').toBeLessThanOrEqual(ceiling.commits);
    expect(letters.drawn, 'components drawn per letter').toBeLessThanOrEqual(ceiling.drawn);
    expect(letters.contexts, 'context values changed per letter').toBeLessThanOrEqual(
      ceiling.contexts,
    );
  });
}
