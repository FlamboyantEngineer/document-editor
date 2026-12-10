// The abbreviation dialog: a glossary entry found by its abbreviation or expansion, or a new one
// added to the glossary, prefilled from the selected text. It inserts the entry's abbreviation in
// place of the selection, in full or short as the writer picks, showing how it will read. An entry
// written as the glossary already has it is inserted rather than added again, and so is one another
// writer added meanwhile.

import { ComboboxField } from '@flamboyantengineer/ui-components/combobox';
import type { Key } from '@flamboyantengineer/ui-components/core';
import type { DialogAction } from '@flamboyantengineer/ui-components/dialog';
import { SegmentedChoice } from '@flamboyantengineer/ui-components/segmented-choice';
import { TextField } from '@flamboyantengineer/ui-components/text-field';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { abbreviationAt } from '../../engine/abbreviations.js';
import { type AbbreviationDisplay, insertAbbreviation } from '../../engine/index.js';
import { hostResult } from '../../host/host-result.js';
import type { GlossaryAdapter, HostResult } from '../../host/index.js';
import { abbreviationDisplayText, type GlossaryEntry } from '../../model/glossary.js';
import { prefillAbbreviation } from '../../model/index.js';
import { isString } from '../../utils/value-guards.js';
import { runCommand } from './command-entries.js';
import { applying, type DialogProps, EditorModal, titleOf } from './dialog-parts.js';

/** An entry as the writer writes it. */
interface Draft {
  readonly abbreviation: string;
  readonly expansion: string;
}

// What the selection prefills a new entry with.
function prefill(view: DialogProps['view']): Draft {
  const { from, to } = view.state.selection;
  const text = view.state.doc.textBetween(from, to, ' ');
  return text.trim() ? prefillAbbreviation(text) : { abbreviation: '', expansion: '' };
}

const keyOf = (text: string) => text.trim().toLowerCase();

// Whether an entry of the glossary reads as the draft does, ignoring case and outer spaces.
const reads = (entry: GlossaryEntry, draft: Draft) =>
  !entry.archivedAt &&
  keyOf(entry.abbreviation) === keyOf(draft.abbreviation) &&
  keyOf(entry.expansion) === keyOf(draft.expansion);

// The glossary's entry that reads as the draft does, looked up as the draft changes.
function useDuplicate(
  { glossary, version }: { glossary: GlossaryAdapter; version: number },
  draft: Draft,
): GlossaryEntry | null {
  const [found, setFound] = useState<{ version: number; entry: GlossaryEntry } | null>(null);
  useEffect(() => {
    const abbreviation = draft.abbreviation.trim();
    if (!abbreviation || !draft.expansion.trim()) return;
    const controller = new AbortController();
    void hostResult(() => glossary.search(abbreviation, { signal: controller.signal })).then(
      (result) => {
        if (controller.signal.aborted || !result.ok) return;
        const entry = result.value.find((each) => reads(each, draft));
        setFound(entry ? { version, entry } : null);
      },
    );
    return () => controller.abort();
  }, [glossary, version, draft]);
  return found?.version === version && reads(found.entry, draft) ? found.entry : null;
}

// Adds the draft to the glossary; when another writer added it meanwhile, the glossary refuses it
// as a conflict and their entry is used.
async function addEntry(
  glossary: GlossaryAdapter,
  draft: Draft,
  signal: AbortSignal,
): Promise<HostResult<GlossaryEntry>> {
  const created = await hostResult(() => glossary.create(draft));
  if (signal.aborted || created.ok || created.error.kind !== 'conflict') return created;
  const found = await hostResult(() => glossary.search(draft.abbreviation.trim(), { signal }));
  const existing = found.ok ? found.value.find((entry) => reads(entry, draft)) : undefined;
  return existing ? { ok: true, value: existing } : created;
}

// The action that adds the draft to the glossary and inserts it, or shows why it could not.
function useAddAction(
  { view, labels, glossary }: Pick<DialogProps, 'view' | 'labels'> & { glossary: GlossaryAdapter },
  {
    draft,
    display,
    onError,
  }: {
    draft: Draft;
    display: AbbreviationDisplay;
    onError: (error: string) => void;
  },
): DialogAction {
  const pending = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => pending.current?.abort(), [view, glossary]);
  return {
    label: labels.addToGlossary,
    isDisabled: !draft.abbreviation.trim() || !draft.expansion.trim(),
    onPress: async (close) => {
      const controller = new AbortController();
      pending.current = controller;
      const result = await addEntry(glossary, draft, controller.signal);
      if (controller.signal.aborted || view.isDestroyed || !view.editable) return;
      if (!result.ok) {
        onError(result.error.message ?? labels.glossaryFailed);
        return;
      }
      close();
      runCommand(view, insertAbbreviation(result.value, display));
    },
  };
}

// How the abbreviation reads, in full or short, and the text it will read.
function DisplayChoice({
  labels,
  display,
  onChange,
  reading,
}: Pick<DialogProps, 'labels'> & {
  display: AbbreviationDisplay;
  onChange: (display: AbbreviationDisplay) => void;
  reading: Draft;
}) {
  const text = abbreviationDisplayText({
    abbr: reading.abbreviation,
    expansion: reading.expansion,
    display,
  });
  return (
    <>
      <SegmentedChoice
        aria-label={labels.abbreviationDisplay}
        options={(['full', 'short'] as const).map((value) => ({
          id: value,
          label: labels.abbreviationForms[value],
        }))}
        value={display}
        onChange={(value) => onChange(value === 'short' ? 'short' : 'full')}
      />
      <p data-abbreviation-preview="">
        {labels.abbreviationPreview}: <span>{text}</span>
      </p>
    </>
  );
}

// A replacement glossary starts its own lookup and selection. The dialog keeps the writer's draft.
function useEntryPicker(glossary: GlossaryAdapter, labels: DialogProps['labels']) {
  const [lookup, setLookup] = useState(() => ({
    glossary,
    version: 0,
    entries: new Map<string, GlossaryEntry>(),
  }));
  const [entry, setEntry] = useState<GlossaryEntry | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  if (lookup.glossary !== glossary) {
    setLookup({ glossary, version: lookup.version + 1, entries: new Map() });
    setEntry(null);
    setError(null);
    setSearchError(null);
  }

  const picker = (
    <ComboboxField
      key={lookup.version}
      label={labels.glossaryEntry}
      autoFocus
      value={entry?.id ?? null}
      onChange={(id: Key | null) =>
        setEntry(isString(id) ? (lookup.entries.get(id) ?? null) : null)
      }
      loadItems={async (query, signal) => {
        const result = await hostResult(() => glossary.search(query, { signal }));
        if (signal?.aborted) return [];
        setSearchError(result.ok ? null : (result.error.message ?? labels.glossarySearchFailed));
        if (!result.ok) return [];
        return result.value.map((each) => {
          lookup.entries.set(each.id, each);
          return { id: each.id, label: each.abbreviation, description: each.expansion };
        });
      }}
    />
  );
  return { picker, scope: lookup, entry, error: error ?? searchError, setError };
}

/** Inserts an abbreviation of a glossary entry, found or added. */
export function AbbreviationDialog({
  view,
  labels,
  onClose,
  glossary,
}: DialogProps & { glossary: GlossaryAdapter }) {
  const { picker, scope, entry, error, setError } = useEntryPicker(glossary, labels);
  const [draft, setDraft] = useState(() => prefill(view));
  const [display, setDisplay] = useState<AbbreviationDisplay>(() =>
    abbreviationAt(view.state)?.node.attrs.display === 'short' ? 'short' : 'full',
  );
  const duplicate = useDuplicate(scope, draft);
  const chosen = entry ?? duplicate;
  const add = useAddAction({ view, labels, glossary }, { draft, display, onError: setError });
  const reading = chosen ?? { abbreviation: draft.abbreviation, expansion: draft.expansion };
  return (
    <EditorModal
      view={view}
      onClose={onClose}
      data-dialog="abbreviation"
      title={titleOf(labels.abbreviation)}
      description={labels.glossaryNotice || undefined}
      error={error ?? undefined}
      primaryAction={
        chosen
          ? applying(view, {
              label: labels.useGlossaryEntry,
              command: insertAbbreviation(chosen, display),
            })
          : add
      }
    >
      {picker}
      <TextField
        label={labels.abbreviationText}
        tracksChanges={false}
        isDisabled={entry !== null}
        value={draft.abbreviation}
        onChange={(abbreviation) => setDraft((current) => ({ ...current, abbreviation }))}
      />
      <TextField
        label={labels.expansion}
        tracksChanges={false}
        isDisabled={entry !== null}
        value={draft.expansion}
        onChange={(expansion) => setDraft((current) => ({ ...current, expansion }))}
      />
      {duplicate && !entry ? (
        <p data-abbreviation-duplicate="">{labels.glossaryDuplicate(duplicate)}</p>
      ) : null}
      <DisplayChoice labels={labels} display={display} onChange={setDisplay} reading={reading} />
    </EditorModal>
  );
}
