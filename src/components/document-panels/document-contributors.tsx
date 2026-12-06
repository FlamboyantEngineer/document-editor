// The contributors pane: one stable row for each writer of the document, by the name the host's
// identity adapter gives them, each in the colour slot their text takes while authorship shows and
// with a card on hover and focus; changes the system made and text no writer is known for have a
// plain row of their own. A switch shows or hides who wrote what.

import { PreviewTrigger } from '@flamboyantengineer/ui-components/hover-card';
import { Switch } from '@flamboyantengineer/ui-components/switch';
import { UserIdentity } from '@flamboyantengineer/ui-components/user-identity';
import type { ReactNode } from 'react';
import {
  type DocumentAuthor,
  getColorSlots,
  hasUnattributedText,
  isAuthorshipShown,
  listDocumentAuthors,
} from '../../engine/index.js';
import type { EditorHost, EditorPerson } from '../../host/index.js';
import { createHooks } from '../../utils/hooks.js';
import { usePeople } from '../../utils/use-people.js';
import { type EditorContext, useEditorPart } from '../document-editor/document-editor.js';
import { GivenEditor } from './given-editor.js';
import { DEFAULT_PANELS_LABELS, type DocumentPanelsLabels } from './panel-labels.js';

/** What the contributors pane lists and how it shows authorship. */
export interface DocumentContributorsProps {
  /** The editor whose writers are listed; the editor holding the pane by default. */
  readonly context?: EditorContext | null | undefined;
  /** The host's adapters: `identity` names the writers by their ids; without it, each is shown by their id. */
  readonly host?: Pick<Partial<EditorHost>, 'identity'> | undefined;
  /** Whether authorship shows; read from the editor's state by default. */
  readonly authorship?: boolean | undefined;
  /** Asks the host to show or hide authorship (the editor's `authorship`); no switch without it. */
  readonly onAuthorshipChange?: ((shown: boolean) => void) | undefined;
  /** The card a named writer's row opens on hover or focus, in place of the editor's. */
  readonly renderCard?: ((person: EditorPerson) => ReactNode) | undefined;
  readonly labels?: Partial<DocumentPanelsLabels> | undefined;
  readonly className?: string | undefined;
}

/** The writer whose changes the system made, not a person. */
const SYSTEM_CONTRIBUTOR = 'system';

const hooks = createHooks('document-contributors', ['list', 'contributor']);

interface Row {
  readonly author: Pick<DocumentAuthor, 'id' | 'slot'>;
  readonly label: string;
  readonly person: EditorPerson | undefined;
}

// The writers by the name they show with, then by id, so a row keeps its place as text is added.
function rowsOf(
  authors: readonly Pick<DocumentAuthor, 'id' | 'slot'>[],
  { people, labels }: { people: ReadonlyMap<string, EditorPerson>; labels: DocumentPanelsLabels },
): Row[] {
  return authors
    .map((author) => {
      const person = people.get(author.id);
      const label =
        author.id === SYSTEM_CONTRIBUTOR ? labels.systemContributor : (person?.name ?? author.id);
      return { author, label, person };
    })
    .sort((a, b) => a.label.localeCompare(b.label) || a.author.id.localeCompare(b.author.id));
}

// A named writer's row opens their card on hover and focus; the system's and an unknown writer's
// are plain text, with no colour or picture.
function ContributorRow({
  row,
  slots,
  renderCard,
}: {
  row: Row;
  slots: number;
  renderCard: DocumentContributorsProps['renderCard'];
}) {
  const { author, label, person } = row;
  const data = { author: author.id, authorSlot: author.slot };
  if (author.id === SYSTEM_CONTRIBUTOR) {
    return <li {...hooks.slot('contributor', { ...data, kind: 'system' })}>{label}</li>;
  }
  const identity = (
    <UserIdentity
      name={label}
      src={person?.avatarUrl}
      colorKey={author.id}
      colorIndex={author.slot}
      colorCount={slots}
    />
  );
  return (
    <li {...hooks.slot('contributor', { ...data, kind: person ? 'person' : 'unresolved' })}>
      {person ? (
        <PreviewTrigger
          trigger="hover"
          previewLabel={label}
          preview={
            renderCard?.(person) ?? <UserIdentity name={person.name} src={person.avatarUrl} />
          }
        >
          {identity}
        </PreviewTrigger>
      ) : (
        identity
      )}
    </li>
  );
}

/** What the pane shows of a state: its writers and their colour slots, and authorship. */
interface ShownWriters {
  readonly slots: number;
  readonly authors: readonly Pick<DocumentAuthor, 'id' | 'slot'>[];
  readonly unknown: boolean;
  readonly shown: boolean;
}

// The writers and their slots, from the text each wrote kept for each block (`listDocumentAuthors`);
// how much each wrote is not shown, so a letter typed draws nothing.
const selectWriters = ({ state }: EditorContext): ShownWriters => {
  const slots = getColorSlots(state);
  return {
    slots,
    authors: listDocumentAuthors(state.doc, slots).map(({ id, slot }) => ({ id, slot })),
    unknown: hasUnattributedText(state.doc),
    shown: isAuthorshipShown(state),
  };
};

const sameWriters = (a: ShownWriters, b: ShownWriters) =>
  a.slots === b.slots &&
  a.unknown === b.unknown &&
  a.shown === b.shown &&
  a.authors.length === b.authors.length &&
  a.authors.every((author, index) => {
    const other = b.authors[index];
    return author.id === other?.id && author.slot === other.slot;
  });

/**
 * The document's writers, with a switch for showing who wrote what. It draws again only when the
 * writers, their colours or authorship change (DOCE-COLLAB-3.4).
 */
export function DocumentContributors(props: DocumentContributorsProps) {
  return (
    <GivenEditor context={props.context}>
      <ContributorsOfEditor {...props} />
    </GivenEditor>
  );
}

function ContributorsOfEditor(props: DocumentContributorsProps) {
  const writers = useEditorPart(selectWriters, sameWriters);
  const people = usePeople(props.host?.identity, writers?.authors.map((author) => author.id) ?? []);
  if (!writers) return null;
  const { slots, authors, unknown } = writers;
  const labels = { ...DEFAULT_PANELS_LABELS, ...props.labels };
  const shown = props.authorship ?? writers.shown;
  const { onAuthorshipChange } = props;
  const rows = rowsOf(authors, { people, labels });
  return (
    <section
      {...hooks.root({ className: props.className, data: { authorship: shown } })}
      aria-label={labels.contributors}
    >
      {onAuthorshipChange ? (
        <Switch isSelected={shown} onChange={onAuthorshipChange}>
          {labels.showAuthorship}
        </Switch>
      ) : null}
      {rows.length === 0 && !unknown ? <p>{labels.noContributors}</p> : null}
      <ul {...hooks.slot('list')}>
        {rows.map((row) => (
          <ContributorRow
            key={row.author.id}
            row={row}
            slots={slots}
            renderCard={props.renderCard}
          />
        ))}
        {unknown ? (
          <li {...hooks.slot('contributor', { kind: 'unknown' })}>{labels.unknownContributor}</li>
        ) : null}
      </ul>
    </section>
  );
}
