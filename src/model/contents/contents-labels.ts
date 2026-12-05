// The words a list of contents shows: its title, what it shows when it lists nothing, and the
// heading over each group of its entries, the defaults in English unless a host gives its own.

import { EXTERNAL_DOCUMENT_REFERENCE_TYPE } from '../reference-format.js';
import type { DEFAULT_CONTENTS_KINDS } from './contents-kinds.js';

/** A list's title, what it shows when it lists nothing, and the heading of each group it shows. */
export interface ContentsLabels {
  title: string;
  empty: string;
  /** The heading over each group of entries, by the group's name; a group without one has none. */
  groups?: Readonly<Record<string, string>> | undefined;
}

/** The labels each default list shows unless a host gives its own. */
export const CONTENTS_LABELS: Readonly<
  Record<keyof typeof DEFAULT_CONTENTS_KINDS, ContentsLabels>
> = {
  toc: { title: 'Table of Contents', empty: 'No headings found.' },
  figures: { title: 'Table of Figures', empty: 'No figures found.' },
  tables: { title: 'Table of Tables', empty: 'No tables found.' },
  codeBlocks: { title: 'Table of Code Blocks', empty: 'No code listings found.' },
  equations: { title: 'Table of Equations', empty: 'No equations found.' },
  references: {
    title: 'References',
    empty: 'No references found.',
    groups: { [EXTERNAL_DOCUMENT_REFERENCE_TYPE]: 'Documents' },
  },
  abbreviations: { title: 'Abbreviations', empty: 'No abbreviations found.' },
};

/** The labels of a kind of list that neither the defaults nor the host label. */
const UNLABELLED_CONTENTS: ContentsLabels = { title: 'Contents', empty: 'Nothing to list.' };

const DEFAULT_LABELS = new Map<string, ContentsLabels>(Object.entries(CONTENTS_LABELS));

/** A kind of list's labels: the host's over the defaults'. */
export function contentsLabels(
  key: string,
  labels: Readonly<Record<string, Partial<ContentsLabels>>> = {},
): ContentsLabels {
  return { ...(DEFAULT_LABELS.get(key) ?? UNLABELLED_CONTENTS), ...labels[key] };
}
