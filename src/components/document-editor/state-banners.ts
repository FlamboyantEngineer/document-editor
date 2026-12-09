// The editor's banners that follow its state: the change suggest mode could not record, and the
// document's scripts running or failed, as values the banners select from the editor's store and
// compare by value, so a letter typed inside a word draws no banner (DOCE-EDITOR-7.1).

import { getScriptsState } from '../../engine/script-state.js';
import { getSuggestionRefusal, type SuggestionRefusal } from '../../engine/suggestion-refusal.js';
import type { DocumentBanner } from './banners.js';
import type { EditorContext } from './editor-context.js';
import type { DocumentEditorLabels } from './editor-labels.js';

// The scripts' banners: one while scripts run, with a busy indicator, and one after a run failed,
// with the first failure's message, until the failed blocks run again or the reader dismisses it.
// Both go with the document: a state of another document has neither.
export function scriptBanners(
  { running, failed }: StateBanners['scripts'],
  { labels, dismissed, dismiss }: BannerDismissal & { labels: DocumentEditorLabels },
): DocumentBanner[] {
  const banners: DocumentBanner[] = [];
  if (running) {
    banners.push({ id: 'scripts-running', isPending: true, title: labels.scriptsRunning });
  }
  const key = `script-error:${failed.key}`;
  if (failed.first !== undefined && !dismissed.has(key)) {
    banners.push({
      id: 'script-error',
      tone: 'warning',
      title: labels.scriptFailed(failed.first, failed.count),
      onClose: dismiss(key),
    });
  }
  return banners;
}

// The change suggest mode could not record, or the edit lock refused, and why, until the writer
// changes the document or dismisses it.
export function refusalBanner(
  refusal: SuggestionRefusal | null,
  { labels, dismissed, dismiss }: BannerDismissal & { labels: DocumentEditorLabels },
): DocumentBanner[] {
  const key = `suggestion-refused:${String(refusal?.count)}`;
  if (!refusal || dismissed.has(key)) return [];
  return [
    {
      id: 'suggestion-refused',
      tone: 'warning',
      title: refusal.reason === 'locked' ? labels.editLocked : labels.suggestionRefused,
      description: labels.suggestionRefusedDetail(refusal.reason),
      onClose: dismiss(key),
    },
  ];
}

// What the banners show of a state: the change suggest mode refused, and whether scripts run and
// which failed.
export function selectStateBanners({ state }: EditorContext) {
  const { running, failed } = getScriptsState(state);
  const [first] = failed.values();
  return {
    refusal: getSuggestionRefusal(state),
    scripts: {
      running: running.size > 0,
      failed: { first, count: failed.size, key: [...failed].join('\n') },
    },
  };
}

type StateBanners = ReturnType<typeof selectStateBanners>;

export const sameStateBanners = (a: StateBanners, b: StateBanners) =>
  a.refusal?.reason === b.refusal?.reason &&
  a.refusal?.count === b.refusal?.count &&
  a.scripts.running === b.scripts.running &&
  a.scripts.failed.first === b.scripts.failed.first &&
  a.scripts.failed.count === b.scripts.failed.count &&
  a.scripts.failed.key === b.scripts.failed.key;

export const NO_STATE_BANNERS: StateBanners = {
  refusal: null,
  scripts: { running: false, failed: { first: undefined, count: 0, key: '' } },
};

interface BannerDismissal {
  readonly dismissed: ReadonlySet<string>;
  readonly dismiss: (key: string) => () => void;
}
