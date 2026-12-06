// Mentions: `@` typed at the start of a block or after a space opens the people whose names match
// what the writer types on, as the host's mentions adapter finds them, and the person chosen takes
// the typed text's place as a mention, followed by a space. The document mentions people only.

import { Avatar } from '@flamboyantengineer/ui-components/avatar';
import type { CompletionListItem } from '@flamboyantengineer/ui-components/completion-list';
import type { Key } from '@flamboyantengineer/ui-components/core';
import type { Command } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { useEffect, useMemo, useState } from 'react';
import { findTriggerAt, replaceTrigger, type TriggerMatch } from '../../engine/index.js';
import { hostResult } from '../../host/host-result.js';
import type { MentionsAdapter, MentionTarget } from '../../host/index.js';
import { createHooks } from '../../utils/hooks.js';
import type { EditorContext } from './editor-context.js';
import { type MenuKeys, TriggerMenu, useTriggerMatch } from './trigger-menu.js';

const hooks = createHooks('document-editor', ['mention-menu']);

/**
 * What the mention menu tells the host; the people come from the host's `mentions` adapter
 * (DOCE-HOST-1.21), whose people the document's text can mention.
 */
export interface MentionOptions {
  /** Told of each person the writer mentions, once the mention is in the document. */
  readonly onMention?: ((person: MentionTarget) => void) | undefined;
}

const AT = { char: '@', allowSpaces: true } as const;

// How long the query rests before the host is asked, so a fast typist asks once.
const QUERY_DELAY = 120;

// The people the host finds for the query, the last ones found while the next are on their way.
function usePeople(adapter: MentionsAdapter, query: string | null) {
  const [found, setFound] = useState<{
    adapter: MentionsAdapter;
    people: readonly MentionTarget[];
  } | null>(null);
  useEffect(() => {
    if (query === null) return undefined;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void hostResult(() => adapter.find(query, { signal: controller.signal })).then((targets) => {
        if (!targets.ok || controller.signal.aborted) return;
        const people = targets.value.filter((target) => target.kind === 'person');
        setFound({ adapter, people });
      });
    }, QUERY_DELAY);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [adapter, query]);
  return query !== null && found?.adapter === adapter ? found : null;
}

// The mention of a person in place of the typed text, and a space after it.
function mentionPerson(match: TriggerMatch, person: MentionTarget): Command {
  return (state, dispatch) => {
    const type = state.schema.nodes.mention;
    if (!type) return false;
    const node = type.create({ userId: person.id, label: person.name });
    return replaceTrigger(match, node)(state, (tr) => dispatch?.(tr.insertText(' ')));
  };
}

/** Whether the writer has typed an `@` the menu may open at. */
export const isMentionTyped = (context: EditorContext): boolean =>
  context.isEditable &&
  !context.locked &&
  Boolean(context.state.schema.nodes.mention) &&
  findTriggerAt(context.state, AT) !== null;

/** What the mention menu reads. */
interface DocumentMentionMenuProps {
  context: EditorContext;
  view: EditorView | null;
  menuKeys: MenuKeys;
  /** The host's mentions adapter, which finds the people. */
  adapter: MentionsAdapter;
  /** The editor's `mentions` prop: `true` for the menu without options. */
  options: boolean | MentionOptions;
}

/**
 * The mention menu (DOCE-EDITOR-4.23): an `@` typed while the writer can edit and the schema has
 * mentions opens the people the host finds for the text typed after it; the person chosen
 * replaces it as a mention.
 */
export function DocumentMentionMenu({
  context,
  view,
  menuKeys,
  adapter,
  options,
}: DocumentMentionMenuProps) {
  const isEnabled =
    context.isEditable &&
    !context.locked &&
    view !== null &&
    Boolean(context.state.schema.nodes.mention);
  const { match, dismiss } = useTriggerMatch(context.state, AT, isEnabled);
  const found = usePeople(adapter, match ? match.query.trim() : null);
  const people = found?.people;
  const items = useMemo(
    () =>
      (people ?? []).map((person): CompletionListItem => ({
        id: person.id,
        label: person.name,
        kind: 'person',
        description: person.description,
        icon: (
          <Avatar
            name={person.name}
            src={person.avatarUrl}
            colorKey={person.id}
            size="xs"
            decorative
          />
        ),
      })),
    [people],
  );
  if (!view || !match || !found) return null;
  const choose = (key: Key, at: TriggerMatch) => {
    const person = found.people.find((each) => each.id === key);
    if (!person) return;
    context.run(mentionPerson(at, person));
    if (options !== true && options !== false) options.onMention?.(person);
  };
  return (
    <TriggerMenu
      {...hooks.slot('mention-menu')}
      view={view}
      match={match}
      dismiss={dismiss}
      items={items}
      menuKeys={menuKeys}
      label={context.labels.mentionMenu}
      emptyState={context.labels.noPeople}
      onChoose={choose}
    />
  );
}
