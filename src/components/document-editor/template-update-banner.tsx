// The editor's offer to move a document to a newer saved revision of its template: a banner while
// the session names one, whose action moves the document to it and then brings the sections the
// writer cannot edit in line with it and renders its references again as the new revision formats
// them, in one step for the reader.

import { Button } from '@flamboyantengineer/ui-components/button';
import type { EditorView } from 'prosemirror-view';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { moveToTemplate } from '../../engine/template-move.js';
import { hostResult } from '../../host/host-result.js';
import type { TemplateFile } from '../../model/index.js';
import type { DocumentBanner } from './banners.js';
import { runCommand } from './command-entries.js';
import type { DocumentEditorLabels } from './editor-labels.js';
import type { EditorSession, EditorSessionDocument } from './save-status-item.js';

const NO_DOCUMENT = {
  subscribe: () => () => undefined,
  get: (): EditorSessionDocument | null => null,
};

interface TemplateUpdateOptions {
  readonly session?: EditorSession | undefined;
  readonly view: EditorView | null;
  readonly template: TemplateFile;
  readonly editable: boolean;
  readonly labels: DocumentEditorLabels;
}

interface TemplateMove {
  readonly id: string;
  readonly revision: string;
  readonly before: TemplateFile;
  readonly source: { readonly store: NonNullable<EditorSession['document']> };
  readonly status: 'moving' | 'moved' | 'failed' | 'superseded';
}

// Synchronize once the session has both accepted the move and shown that revision.
function useSyncMovedTemplate(
  move: TemplateMove | null,
  pin: EditorSessionDocument['pin'] | undefined,
  { view, template, editable }: TemplateUpdateOptions,
) {
  const applied = useRef<TemplateMove | null>(null);
  useEffect(() => {
    if (!move || move.status !== 'moved' || applied.current === move) return;
    if (pin?.id !== move.id || pin.revision !== move.revision || template === move.before) return;
    if (!editable || !view || view.isDestroyed || !view.editable) return;
    applied.current = move;
    runCommand(view, moveToTemplate(template));
  }, [move, pin, view, template, editable]);
}

function useTemplateMove(store: NonNullable<EditorSession['document']>) {
  const source = useMemo(() => ({ store }), [store]);
  const attached = useRef<typeof source | null>(null);
  const [move, setMove] = useState<TemplateMove | null>(null);
  useLayoutEffect(() => {
    attached.current = source;
    return () => {
      attached.current = null;
    };
  }, [source]);
  const request = (
    target: Pick<TemplateMove, 'id' | 'revision' | 'before'>,
    setTemplate: NonNullable<EditorSession['setTemplate']>,
  ) => {
    if (attached.current !== source || (move?.source === source && move.status === 'moving'))
      return;
    const started: TemplateMove = { ...target, source, status: 'moving' };
    setMove(started);
    const { id, revision } = target;
    void hostResult(() => setTemplate({ id, revision })).then((result) => {
      const status = result.ok
        ? 'moved'
        : result.error.kind === 'conflict'
          ? 'superseded'
          : 'failed';
      setMove((current) => (current === started ? { ...started, status } : current));
    });
  };
  return { move: move?.source === source ? move : null, request };
}

/**
 * The banner offering a newer revision of the document's template, while the reader can edit and
 * the session names one (`templateUpdate`); null otherwise.
 */
export function useTemplateUpdateBanner(options: TemplateUpdateOptions): DocumentBanner | null {
  const { session, view, template, editable, labels } = options;
  const store = session?.document ?? NO_DOCUMENT;
  const document = useSyncExternalStore(store.subscribe, store.get, store.get);
  const { move, request } = useTemplateMove(store);
  const { templateUpdate: update, pin } = document ?? {};
  useSyncMovedTemplate(move, pin, options);
  const setTemplate = session?.setTemplate;
  if (!editable || !update || !pin || !setTemplate) return null;
  const failed =
    move?.status === 'failed' && move.id === pin.id && move.revision === update.revision;
  return {
    id: 'template-update',
    tone: 'info',
    title: labels.templateUpdated,
    description: failed ? labels.templateUpdateFailed : undefined,
    actions: (
      <Button
        size="sm"
        isDisabled={!view || move?.status === 'moving'}
        onPress={() =>
          request({ id: pin.id, revision: update.revision, before: template }, setTemplate)
        }
      >
        {labels.updateTemplate}
      </Button>
    ),
  };
}
