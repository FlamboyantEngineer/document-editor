// The template editor's typed fields: text, a length, a font and a numbering format. What is typed
// stays a draft of the field until Enter or leaving the field commits it, so a document beside the
// editor restyles once per edit rather than per key; Escape puts the template's value back, a draft
// that is not valid shows why and is never committed, and an emptied field inherits again.

import { type ComboboxEntry, ComboboxField } from '@flamboyantengineer/ui-components/combobox';
import { SelectField } from '@flamboyantengineer/ui-components/select-field';
import { TextField } from '@flamboyantengineer/ui-components/text-field';
import { isComposingKey } from '@flamboyantengineer/ui-components/utils';
import { useEffect, useEffectEvent, useRef } from 'react';
import { isString, type JsonValue } from '../../utils/value-guards.js';
import type { MeasuredStyle } from '../measured-style.js';
import { NUMBERING_OPTIONS, NUMBERING_PRESETS } from './numbering-presets.js';
import type { ControlProps } from './setting-controls.js';
import { useCommitOnLeave, useTemplateDraft, useTextDraft } from './setting-drafts.js';
import { templateEditorHooks as hooks } from './template-editor-hooks.js';

const shown = (value: JsonValue | undefined) =>
  value === undefined || value === null ? '' : isString(value) ? value : String(value);

// A length: a non-negative number and a unit, such as `12pt` or `20mm`.
const LENGTH = /^\d+(\.\d+)?(pt|px|mm|cm|in|em|rem)$/;
// A number without a unit, read as pixels.
const PIXELS = /^\d+(\.\d+)?$/;

/** A typed length as a template writes it: a number alone in pixels; null when it is not one. */
function lengthOf(text: string): string | null {
  const length = text.trim().replaceAll(/\s+/g, '');
  if (PIXELS.test(length)) return `${length}px`;
  return LENGTH.test(length) ? length : null;
}

// What a numbering format may hold: a level's character and the separators between levels.
const NOT_NUMBERING = /[^1aAiI.\-) _]/g;

/** A numbering format with what it may not hold left out. */
const cleanNumbering = (text: string) => text.replaceAll(NOT_NUMBERING, '');

// The props of a typed field that commits a draft: the field's value, kept until it is committed,
// whether the field is dirty, and the committed value.
interface DraftField {
  readonly committedValue: string;
  readonly value: string;
  readonly tracksChanges: true;
  readonly changeLayout: 'hidden';
}

// The draft of a typed field: its text, the props that make the field commit it, and the commit,
// which writes a valid text, an emptied one inheriting again; an invalid draft is reported.
function useDraftField(
  props: ControlProps,
  read: (text: string) => { value: JsonValue; problem?: string | null | undefined },
) {
  const committed = shown(props.value);
  const [text, setText] = useTextDraft(committed);
  const problem = text === committed ? null : (read(text).problem ?? null);
  useTemplateDraft(problem !== null ? 'invalid' : text === committed ? 'clean' : 'pending');
  const commit = (next: string) => {
    if (next === committed) return;
    const { value, problem: wrong } = read(next);
    if (!wrong) props.onChange(next.trim() === '' ? null : value);
  };
  useCommitOnLeave(() => commit(text));
  const field: DraftField = {
    committedValue: committed,
    value: text,
    tracksChanges: true,
    changeLayout: 'hidden',
  };
  return { text, setText, problem, commit, field };
}

/** Text, such as the text before a number. */
export function TextControl(props: ControlProps) {
  const { setting, value, common, placeholder } = props;
  const check = (text: string) => setting.check?.(text) ?? null;
  const draft = useDraftField(props, (text) => ({ value: text, problem: check(text) }));
  return (
    <TextField
      {...common}
      {...draft.field}
      placeholder={draft.text === '' ? placeholder : undefined}
      errorMessage={draft.problem ?? check(shown(value)) ?? common.errorMessage}
      // Text is kept as typed, spaces too.
      onChange={draft.setText}
      onCommit={draft.commit}
    />
  );
}

/** A length, such as `12pt` or `20mm`, or a number alone, in pixels. */
export function LengthControl(props: ControlProps) {
  const { common, placeholder, fieldLabels } = props;
  const draft = useDraftField(props, (text) => {
    const length = lengthOf(text);
    return { value: length, problem: text.trim() && !length ? fieldLabels.lengthInvalid : null };
  });
  return (
    <TextField
      {...common}
      {...draft.field}
      placeholder={draft.text === '' ? placeholder : undefined}
      errorMessage={draft.problem ?? common.errorMessage}
      onChange={draft.setText}
      onCommit={draft.commit}
    />
  );
}

// A preset's key is its format. Custom text is limited to the same numbering characters.
const formatOf = (entry: ComboboxEntry) =>
  entry === null ? '' : 'id' in entry ? String(entry.id) : cleanNumbering(entry.text);

// Returning a picked option as typed text would start a new search as the list closes.
function savedFormat(text: string): ComboboxEntry {
  if (!text) return null;
  return NUMBERING_PRESETS.includes(text) ? { id: text } : { text };
}

/** A numbering format, typed or picked from the formats offered with the numbers each gives. */
export function NumberingControl(props: ControlProps) {
  const { setting, value, common, placeholder } = props;
  const check = (text: string) => setting.check?.(text) ?? null;
  const draft = useDraftField(props, (text) => ({ value: text, problem: check(text) }));
  const saved = savedFormat(draft.field.committedValue);
  // Tab can move to Clear without leaving the field. Escape belongs to an open list first.
  const input = useRef<HTMLInputElement>(null);
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || isComposingKey(event)) return;
    if (event.key === 'Tab') draft.commit(draft.text);
    if (event.key === 'Escape' && input.current?.getAttribute('aria-expanded') !== 'true')
      draft.setText(shown(value));
  });
  useEffect(() => {
    const element = input.current;
    element?.addEventListener('keydown', onKey);
    return () => element?.removeEventListener('keydown', onKey);
  }, []);
  return (
    <ComboboxField
      {...common}
      inputRef={input}
      allowsCustomValue
      menuTrigger="focus"
      defaultItems={NUMBERING_OPTIONS}
      tracksChanges
      changeLayout="hidden"
      committedValue={saved}
      value={
        draft.text === draft.field.committedValue ? saved : draft.text ? { text: draft.text } : null
      }
      placeholder={draft.text === '' ? placeholder : undefined}
      errorMessage={draft.problem ?? check(shown(value)) ?? common.errorMessage}
      onChange={(entry) => draft.setText(formatOf(entry))}
      onCommit={(entry) => draft.commit(formatOf(entry))}
    />
  );
}

// A font's name drawn in that font, through the reference stylesheet.
const inFont = (font: string): MeasuredStyle => ({ '--de-font-option': JSON.stringify(font) });

/** A font, picked from those offered, each drawn in its own font; picking commits it at once. */
export function FontControl(props: ControlProps) {
  const { value, onChange, fonts = [], common, inheritedLabel, inheritedFrom, placeholder } = props;
  const own = isString(value) && value ? value : null;
  // A font the template names that is not offered stays listed, so it shows.
  const listed = own && !fonts.includes(own) ? [own, ...fonts] : fonts;
  return (
    <SelectField
      {...common}
      options={listed.map((font) => ({ id: font, label: font }))}
      value={own}
      emptyLabel={inheritedLabel(placeholder ?? '—', inheritedFrom)}
      renderOption={(option) => (
        <span {...hooks.slot('font-option')} style={inFont(option.label)}>
          {option.label}
        </span>
      )}
      onChange={(key) => onChange(key === null || key === '' ? null : String(key))}
    />
  );
}
