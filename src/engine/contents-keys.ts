// Keyboard choice of a list of contents' entries (DOCE-CONTENTS-2.4): one entry of a list is in the
// tab order, the arrow keys, Home and End move the focus between them, and Enter or Space chooses one.

const ENTRY_MOVES = new Map<string, (entries: number, at: number) => number>([
  ['ArrowDown', (entries, at) => Math.min(entries - 1, at + 1)],
  ['ArrowUp', (_entries, at) => Math.max(0, at - 1)],
  ['Home', () => 0],
  ['End', (entries) => entries - 1],
]);

/**
 * Enter or Space chooses an entry; the arrow keys, Home and End move the focus between a list's
 * entries, keeping the one focused in the tab order.
 */
function onEntryKey(event: KeyboardEvent, row: HTMLElement, choose: Choose | null) {
  if (choose && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault();
    choose();
    return;
  }
  const move = ENTRY_MOVES.get(event.key);
  const list = row.parentElement;
  if (!move || !list) return;
  event.preventDefault();
  const entries = [...list.querySelectorAll<HTMLElement>(`:scope > ${CHOOSABLE}`)];
  const next = entries[move(entries.length, entries.indexOf(row))];
  if (!next) return;
  for (const entry of entries) entry.tabIndex = entry === next ? 0 : -1;
  next.focus();
}

// Goes to an entry: on a click, which it may decline, or on a key.
type Choose = (event?: MouseEvent) => void;

// The rows the keys reach: those that take the reader somewhere.
const CHOOSABLE = '[data-choosable]';

/**
 * Makes an entry reachable with the keys, and choosable with a click or Enter or Space; a link
 * (`choose` null) opens as a link does. The list puts its first one in the tab order.
 */
export function chooseEntryWith(row: HTMLElement, choose: Choose | null) {
  row.tabIndex = -1;
  row.dataset.choosable = '';
  if (choose) row.addEventListener('click', (event) => choose(event));
  row.addEventListener('keydown', (event) => onEntryKey(event, row, choose));
}
