// The editor's banners that follow its state: the change suggest mode could not record, the
// references an update left as they read, and the document's scripts running or failed, as values the banners select from the editor's store and
// compare by value, so a letter typed inside a word draws no banner (DOCE-EDITOR-7.1).

import { useState } from 'react';
import { getReferencesLeft, type ReferencesLeft } from '../../engine/references.js';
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
function refusalBanner(
  refusal: SuggestionRefusal | null,
  {
    labels,
    dismissed,
    dismiss,
  }: {
    labels: DocumentEditorLabels;
    dismissed: SuggestionRefusal | null;
    dismiss: (refusal: SuggestionRefusal) => void;
  },
): DocumentBanner[] {
  if (!refusal || refusal === dismissed) return [];
  return [
    {
      id: 'suggestion-refused',
      tone: 'warning',
      title: refusal.reason === 'locked' ? labels.editLocked : labels.suggestionRefused,
      description: labels.suggestionRefusedDetail(refusal.reason),
      onClose: () => dismiss(refusal),
    },
  ];
}

// How many references the last update left as they read because a pending suggestion holds their
// text, until the writer changes the document or dismisses it (DOCE-REFERENCES-1.3).
function referencesLeftBanner(
  left: ReferencesLeft | null,
  {
    labels,
    dismissed,
    dismiss,
  }: {
    labels: DocumentEditorLabels;
    dismissed: ReferencesLeft | null;
    dismiss: (left: ReferencesLeft) => void;
  },
): DocumentBanner[] {
  if (!left || left === dismissed) return [];
  return [
    {
      id: 'references-left',
      title: labels.referencesLeft(left.count),
      onClose: () => dismiss(left),
    },
  ];
}

// The banners of the change refused last and of the references an update left, each until the
// writer changes the document or dismisses it.
export function useNoticeBanners(
  { refusal, referencesLeft }: Pick<StateBanners, 'refusal' | 'referencesLeft'>,
  labels: DocumentEditorLabels,
): DocumentBanner[] {
  const [dismissedRefusal, dismissRefusal] = useState<SuggestionRefusal | null>(null);
  const [dismissedLeft, dismissLeft] = useState<ReferencesLeft | null>(null);
  return [
    ...refusalBanner(refusal, { labels, dismissed: dismissedRefusal, dismiss: dismissRefusal }),
    ...referencesLeftBanner(referencesLeft, {
      labels,
      dismissed: dismissedLeft,
      dismiss: dismissLeft,
    }),
  ];
}

// What the banners show of a state: the change suggest mode refused, the references an update
// left, and whether scripts run and
// which failed.
export function selectStateBanners({ state }: EditorContext) {
  const { running, failed } = getScriptsState(state);
  const [first] = failed.values();
  return {
    refusal: getSuggestionRefusal(state),
    referencesLeft: getReferencesLeft(state),
    scripts: {
      running: running.size > 0,
      failed: { first, count: failed.size, key: [...failed].join('\n') },
    },
  };
}

type StateBanners = ReturnType<typeof selectStateBanners>;

export const sameStateBanners = (a: StateBanners, b: StateBanners) =>
  a.refusal === b.refusal &&
  a.referencesLeft === b.referencesLeft &&
  a.scripts.running === b.scripts.running &&
  a.scripts.failed.first === b.scripts.failed.first &&
  a.scripts.failed.count === b.scripts.failed.count &&
  a.scripts.failed.key === b.scripts.failed.key;

export const NO_STATE_BANNERS: StateBanners = {
  refusal: null,
  referencesLeft: null,
  scripts: { running: false, failed: { first: undefined, count: 0, key: '' } },
};

interface BannerDismissal {
  readonly dismissed: ReadonlySet<string>;
  readonly dismiss: (key: string) => () => void;
}
