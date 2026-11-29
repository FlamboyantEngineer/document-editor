import type { Key } from '@flamboyantengineer/ui-components/core';
import { useState } from 'react';
import type { HistoricalView } from '../../session/versions.js';

// The versions a historical view shows, as the history's selection.
const viewKeys = (view: HistoricalView<unknown> | null): Key[] => {
  if (!view) return [];
  const shown = view.version.version.revision;
  return view.previous ? [view.previous.version.revision, shown] : [shown];
};

// The rows the reader picked and what picking does: views the version at once with `viewOnPick`,
// or else only marks it for comparing, its row actions viewing it; two picked compare.
export function useVersionPicks<R>(options: {
  viewOnPick: boolean;
  current: string | null;
  view: HistoricalView<R> | null;
  show: (revision: string, compareWith?: string) => void;
  leave: () => void;
}) {
  const { viewOnPick, current, show, leave } = options;
  const [picked, setPicked] = useState<ReadonlySet<Key>>(new Set());
  const open = (revision: string | undefined) => {
    if (revision === undefined || revision === current) leave();
    else show(revision);
  };
  return {
    selectedKeys:
      picked.size === 2 || (!viewOnPick && picked.size > 0) ? picked : viewKeys(options.view),
    onSelectionChange: (keys: Set<Key>) => {
      const [first, second] = [...keys].map(String);
      setPicked(second === undefined && viewOnPick ? new Set() : keys);
      if (second === undefined && viewOnPick) open(first);
    },
    onView: (key: Key) => {
      setPicked(new Set());
      open(String(key));
    },
    onCompare: ([older, newer]: [Key, Key]) => {
      setPicked(new Set());
      show(String(newer), String(older));
    },
  };
}
