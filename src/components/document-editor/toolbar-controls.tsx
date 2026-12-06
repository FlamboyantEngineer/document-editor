// The toolbar's own controls: the text style of the selected blocks and the table button with its
// grid. Each reflects the selection and is disabled while its command cannot run.

import { Button } from '@flamboyantengineer/ui-components/button';
import { type Key, TableGlyph } from '@flamboyantengineer/ui-components/core';
import { GridSizePicker } from '@flamboyantengineer/ui-components/grid-size-picker';
import { Popover, PopoverTrigger } from '@flamboyantengineer/ui-components/popover';
import { SelectField } from '@flamboyantengineer/ui-components/select-field';
import { Shortcut } from '@flamboyantengineer/ui-components/shortcut';
import { type CSSProperties, memo, type ReactNode, useCallback, useMemo } from 'react';
import { findCustomStyleAt, insertTable } from '../../engine/index.js';
import { createHooks } from '../../utils/hooks.js';
import { customPropertiesStyle, type MeasuredStyle } from '../measured-style.js';
import { blockStyle, blockStyles } from './block-styles.js';
import type { EditorContext } from './editor-context.js';
import type { DocumentEditorLabels } from './editor-labels.js';
import { useEditorPart, useEditorReader } from './editor-store.js';
import { useCommandShown, usePopoverCommand } from './popover-command.js';
import { sameBasics, toolbarBasics } from './toolbar-items.js';

// The toolbar's slots, in the editor's hooks.
const hooks = createHooks('document-editor', ['block-style', 'style-preview']);

// The template properties a text style preview reads: the paragraph's and the headings'.
function previewProperties(templateStyle: Readonly<Record<string, string>>): MeasuredStyle {
  return customPropertiesStyle(
    Object.fromEntries(
      Object.entries(templateStyle).filter(([name]) => PREVIEW_PROPERTY.test(name)),
    ),
  );
}

const PREVIEW_PROPERTY = /^--doc-(paragraph|heading-[1-6])-/;

// What the field shows for a state: the style at the selection and whether it can be changed.
interface StyleShown {
  readonly value: string | null;
  readonly isCustom: boolean;
  readonly isDisabled: boolean;
}

function styleShown(context: EditorContext): StyleShown {
  const custom = findCustomStyleAt(context.state);
  return {
    value: custom ? `custom:${custom}` : blockStyle(context.state),
    isCustom: Boolean(custom),
    isDisabled: !context.isEditable || context.locked,
  };
}

const sameStyle = (a: StyleShown, b: StyleShown) =>
  a.value === b.value && a.isCustom === b.isCustom && a.isDisabled === b.isDisabled;

// The field as a state shows it: drawn again only when the style shown, whether it can be changed,
// or the styles offered change, not for each key typed in a block (DOCE-EDITOR-1.7).
const BlockStyleField = memo(function BlockStyleField({
  value,
  isCustom,
  isDisabled,
  labels,
  options,
  preview,
  onChoose,
}: {
  value: string | null;
  isCustom: boolean;
  isDisabled: boolean;
  labels: DocumentEditorLabels;
  options: readonly {
    id: string;
    label: string;
    shortcut: string | undefined;
    tooltip: ReactNode;
  }[];
  preview: CSSProperties;
  onChoose: (key: Key | null) => void;
}) {
  return (
    <SelectField
      // The style picked shows in its own look while the field is closed, too.
      {...hooks.slot('block-style', { 'block-style': isCustom ? 'custom' : value })}
      size="sm"
      density="compact"
      label={labels.blockType}
      labelLayout="control-only"
      placeholder={labels.blockType}
      options={options}
      renderOption={(option) => (
        // Each style's name in the style it sets, but for its size.
        <span {...hooks.slot('style-preview')} data-block-style={option.id} style={preview}>
          {option.label}
        </span>
      )}
      value={value}
      tracksChanges={false}
      onChange={onChoose}
      isDisabled={isDisabled}
    />
  );
});

/** The text style field, its options previewed in the template's look. */
export function BlockStyleSelect({
  templateStyle,
  customStyles,
}: {
  templateStyle: Readonly<Record<string, string>>;
  customStyles: readonly string[];
}) {
  const basics = useEditorPart(toolbarBasics, sameBasics);
  const shown = useEditorPart(styleShown, sameStyle);
  const styles = useMemo(
    () =>
      basics
        ? blockStyles(basics.schema, basics.labels, { shortcuts: basics.shortcuts, customStyles })
        : [],
    [basics, customStyles],
  );
  const options = useMemo(
    () =>
      styles.map(({ id, label, shortcut }) => ({
        id,
        label,
        shortcut,
        // Its name and key, beside the option while it is hovered or focused.
        tooltip: shortcut ? (
          <>
            {label} (<Shortcut chord={shortcut} appearance="text" />)
          </>
        ) : undefined,
      })),
    [styles],
  );
  const preview = useMemo(() => previewProperties(templateStyle), [templateStyle]);
  // A choice runs on the state shown last.
  const read = useEditorReader();
  const choose = useCallback(
    (key: Key | null) => {
      const style = styles.find((each) => each.id === key);
      if (style) read()?.run(style.command);
    },
    [styles, read],
  );
  if (!basics || !shown) return null;
  return (
    <BlockStyleField
      value={shown.value}
      isCustom={shown.isCustom}
      isDisabled={shown.isDisabled}
      labels={basics.labels}
      options={options}
      preview={preview}
      onChoose={choose}
    />
  );
}

// Whether a table can go at the selection.
const ANY_TABLE = insertTable({ rows: 1, columns: 1 });

/** The table button, opening the grid that sizes a new table. */
export function TableButton() {
  const { isOpen, setOpen, choose } = usePopoverCommand();
  const shown = useCommandShown(ANY_TABLE);
  if (!shown) return null;
  const { labels } = shown;
  return (
    <PopoverTrigger isOpen={isOpen && shown.editable} onOpenChange={setOpen}>
      <Button
        icon={TableGlyph}
        label={labels.insertTable}
        tooltip={isOpen ? labels.insertTableHint : labels.insertTable}
        size="sm"
        isDisabled={!shown.enabled}
      />
      <Popover placement="bottom start" aria-label={labels.insertTable} isNonModal>
        <GridSizePicker
          aria-label={labels.insertTable}
          autoFocus
          onSelect={({ rows, columns }) => {
            choose(insertTable({ rows, columns }));
          }}
        />
      </Popover>
    </PopoverTrigger>
  );
}
