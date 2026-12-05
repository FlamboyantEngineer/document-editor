// The editor owns revision policy; the shared collection owns selection and keyboard navigation.
import {
  type Key,
  type Selection,
  useTimeZone,
  useUiLocale,
  useUiStrings,
} from '@flamboyantengineer/ui-components/core';
import { InlineError } from '@flamboyantengineer/ui-components/inline-error';
import { Stack } from '@flamboyantengineer/ui-components/layout';
import { ListView } from '@flamboyantengineer/ui-components/list-row';
import type { MenuEntry } from '@flamboyantengineer/ui-components/menu';
import { useState } from 'react';
import { useRevisionActions } from './revision-actions.js';
import { RevisionDialog } from './revision-dialog.js';
import { revisionHooks as hooks } from './revision-hooks.js';
import type { RevisionItem, RevisionTimeFormat } from './revision-item.js';
import { DEFAULT_REVISION_LABELS, type RevisionLabels } from './revision-labels.js';
import { RevisionRow } from './revision-row.js';
import { RevisionToolbar } from './revision-toolbar.js';

interface RevisionListProps {
  labels?: Partial<RevisionLabels> | undefined;
  'aria-label': string;
  versions: readonly RevisionItem[];
  currentKey?: Key | null | undefined;
  selectedKeys?: Iterable<Key> | undefined;
  onSelectionChange: (keys: Set<Key>) => void;
  onCompare?: ((keys: [Key, Key]) => void) | undefined;
  /** Offers to view a version from its row's actions. */
  onView?: ((key: Key) => void) | undefined;
  onRestore?: ((key: Key) => void | Promise<void>) | undefined;
  onRename?: ((key: Key, label: string) => void | Promise<void>) | undefined;
  /** The host's own entries in a version's row actions, after the editor's. */
  rowActions?: ((key: Key) => readonly MenuEntry[]) | undefined;
  showFilters?: boolean | undefined;
  isLoading?: boolean | undefined;
  error?: string | undefined;
  onRetry?: (() => void) | undefined;
  className?: string | undefined;
}

/** Revision times in the provider's locale and zone, so a server render and hydration agree. */
export function useRevisionTimeFormat(): RevisionTimeFormat {
  return {
    locale: useUiLocale(),
    timeZone: useTimeZone(),
    unknownTime: useUiStrings().unknownTime,
  };
}

/** History selection, folding, filters and revision actions belong to the editor. */
function useRevisionList(props: RevisionListProps) {
  const { versions, onSelectionChange } = props;
  const labels = { ...DEFAULT_REVISION_LABELS, ...props.labels };
  const [namedOnly, setNamedOnly] = useState(false);
  const [person, setPerson] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<Key>>(new Set());
  const actions = useRevisionActions(props);
  const timeFormat = useRevisionTimeFormat();
  const all = versions.flatMap((version) => [version, ...(version.children ?? [])]);
  const people = [
    ...new Set(
      all.flatMap((version) => (version.person?.name.trim() ? [version.person.name.trim()] : [])),
    ),
  ];
  const known = new Set(all.map((version) => version.id));
  const selected = new Set([...(props.selectedKeys ?? [])].filter((key) => known.has(key)));
  const matches = (item: RevisionItem) =>
    (!namedOnly || Boolean(item.label?.trim())) && (!person || item.person?.name.trim() === person);
  const visible = versions.flatMap((version) => {
    const children = (version.children ?? []).filter(matches);
    return [
      ...(matches(version) ? [{ version, nested: false }] : []),
      ...(expanded.has(version.id) || !matches(version)
        ? children.map((child) => ({ version: child, nested: true }))
        : []),
    ];
  });
  // Select-all cannot pick the two versions a comparison takes, so it changes nothing.
  const choose = (keys: Selection) => {
    if (keys === 'all') return;
    const added = [...keys].filter((key) => !selected.has(key));
    const kept = [...selected].filter((key) => keys.has(key));
    onSelectionChange(new Set([...kept, ...added].slice(-2)));
  };
  const compare = () => {
    const [later, earlier, ...more] = all
      .flatMap((version) => (selected.has(version.id) ? [version.id] : []))
      .reverse();
    if (later !== undefined && earlier !== undefined && more.length === 0) {
      props.onCompare?.([later, earlier]);
    }
  };
  const toggle = (key: Key) =>
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  return {
    labels,
    timeFormat,
    namedOnly,
    setNamedOnly,
    person,
    setPerson,
    expanded,
    ...actions,
    people,
    hasVersions: all.length > 0,
    selected,
    visible,
    choose,
    compare,
    toggle,
  };
}

/** The editor's saved-revision collection and the dialogs its actions open. */
export function RevisionList(props: RevisionListProps) {
  const { onRename, onRestore, onView } = props;
  const model = useRevisionList(props);
  return (
    <Stack
      space="sm"
      {...hooks.root({ className: props.className, data: { loading: props.isLoading } })}
    >
      {props.showFilters !== false || props.onCompare ? (
        <RevisionToolbar
          showFilters={props.showFilters !== false}
          namedOnly={model.namedOnly}
          onNamedOnlyChange={model.setNamedOnly}
          person={model.person}
          onPersonChange={model.setPerson}
          people={model.people}
          labels={model.labels}
          onCompare={props.onCompare ? model.compare : undefined}
          canCompare={model.selected.size === 2}
        />
      ) : null}
      {props.error ? (
        <InlineError onRetry={props.onRetry} {...hooks.slot('error')}>
          {props.error}
        </InlineError>
      ) : null}
      <ListView
        {...hooks.slot('list')}
        aria-label={props['aria-label']}
        selectionMode="multiple"
        selectionBehavior="toggle"
        selectedKeys={model.selected}
        onSelectionChange={model.choose}
        isLoading={props.isLoading}
        renderEmptyState={() =>
          // An error says why there is nothing to list; an empty state would contradict it.
          props.error ? null : (
            <span {...hooks.slot('empty')}>
              {model.hasVersions ? model.labels.noMatchingRevisions : model.labels.noRevisions}
            </span>
          )
        }
      >
        {model.visible.map(({ version, nested }) => (
          <RevisionRow
            key={version.id}
            version={version}
            nested={nested}
            currentKey={props.currentKey}
            expanded={model.expanded.has(version.id)}
            onToggle={() => model.toggle(version.id)}
            labels={model.labels}
            timeFormat={model.timeFormat}
            canView={Boolean(onView)}
            canRename={Boolean(onRename)}
            canRestore={Boolean(onRestore && version.id !== props.currentKey)}
            hostActions={props.rowActions?.(version.id) ?? []}
            onAction={(action) =>
              action === 'view' ? onView?.(version.id) : model.openDialog(version.id, action)
            }
          />
        ))}
      </ListView>
      {model.dialog ? (
        <RevisionDialog
          key={`${String(model.dialog.version.id)}:${model.dialog.action}`}
          {...model.dialog}
          labels={model.labels}
          timeFormat={model.timeFormat}
          onClose={model.closeDialog}
          onRename={model.rename}
          onRestore={model.restore}
        />
      ) : null}
    </Stack>
  );
}
