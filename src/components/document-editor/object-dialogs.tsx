// The editor's dialogs for the objects at the selection: math written as LaTeX with its preview, a
// figure uploaded or by address, a link's address, code linked from an address the host
// resolves, and a symbol. Each changes the object selected, or inserts one where the selection is.

import type { CharacterGridCategory } from '@flamboyantengineer/ui-components/character-grid';
import type { RichTextNodeViewProps } from '@flamboyantengineer/ui-components/rich-text-editor';
import { TextField } from '@flamboyantengineer/ui-components/text-field';
import type { EditorState } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { type ComponentType, memo, Suspense, useCallback, useState } from 'react';
import { findCaptionedAt, findCaptionNode, setCaption } from '../../engine/index.js';
import type { EditorHost } from '../../host/index.js';
import type { TemplateFile } from '../../model/index.js';
import {
  applying,
  type DialogProps,
  EditorModal,
  type HostDialogProps,
  titleOf,
} from './dialog-parts.js';
import type { DocumentEditorProps } from './document-editor.js';
import type { ObjectDialog } from './editor-context.js';
import type { DocumentEditorLabels } from './editor-labels.js';
import { DialogLoadFailed, lazyDialog } from './lazy-dialog.js';
import { SURFACE_LOADERS } from './lazy-surfaces.js';
import { LinkDialog } from './link-dialog.js';
import { MathDialog } from './math-dialog.js';
import type { EditorSession } from './save-status-item.js';
import { SymbolDialog } from './symbol-dialog.js';
import { DEFAULT_SYMBOLS } from './symbols.js';

/** What the editor's dialogs need beside the view. */
interface ObjectDialogsProps {
  /** The dialog open, or null. */
  dialog: ObjectDialog | null;
  view: EditorView | null;
  labels: DocumentEditorLabels;
  /** The host's adapters the editor reads (DOCE-HOST-1.31). */
  host?: Partial<EditorHost> | undefined;
  /** The template references are formatted by. */
  template: TemplateFile;
  /** The host's node views, which the script preview draws as the editor does. */
  nodeViews?: Readonly<Record<string, ComponentType<RichTextNodeViewProps>>> | undefined;
  /** The symbol picker's characters, as the toolbar's (`symbols`). */
  symbols?: readonly CharacterGridCategory[] | undefined;
  /** The host's own dialogs by name, which `openDialog({ kind: 'host', name })` opens. */
  dialogs?: Readonly<Record<string, ComponentType<HostDialogProps>>> | undefined;
  onClose: () => void;
}

const ignore = () => undefined;

// The dialogs few sessions open, with the controls only they use (the code editor, the asset
// picker, the reference finder), load the first time one opens, so the editor's own code does not
// carry them (DOCE-ENTRY-2.2).
const FigureDialog = /* @__PURE__ */ lazyDialog(
  async () => (await SURFACE_LOADERS.figure()).FigureDialog,
);
const DiagramDrawing = /* @__PURE__ */ lazyDialog(
  async () => (await SURFACE_LOADERS.figure()).DiagramDrawing,
);
const FigureResizeDialog = /* @__PURE__ */ lazyDialog(
  async () => (await SURFACE_LOADERS.figure()).FigureResizeDialog,
);
const ReferenceDialog = /* @__PURE__ */ lazyDialog(
  async () => (await SURFACE_LOADERS.reference()).ReferenceDialog,
);
const ReferenceUpdateDialog = /* @__PURE__ */ lazyDialog(
  async () => (await SURFACE_LOADERS.reference()).ReferenceUpdateDialog,
);
const AbbreviationDialog = /* @__PURE__ */ lazyDialog(
  async () => (await SURFACE_LOADERS.abbreviation()).AbbreviationDialog,
);
const ScriptDialog = /* @__PURE__ */ lazyDialog(
  async () => (await SURFACE_LOADERS.script()).ScriptDialog,
);
const LinkedCodeDialog = /* @__PURE__ */ lazyDialog(
  async () => (await SURFACE_LOADERS['linked-code']()).LinkedCodeDialog,
);

/**
 * The dialog the editor shows, and the ways to open and close it. The dialogs change the document,
 * so they belong to a writer who can edit: a dialog asked for while they cannot is not kept, and
 * one open when they no longer can, or when the host switches documents, is closed for good.
 */
export function useObjectDialog({
  isEditable = true,
  session,
  comments,
}: Pick<DocumentEditorProps, 'isEditable' | 'session' | 'comments'>) {
  const document = session?.document;
  const documentId = comments?.documentId;
  const [opened, setOpened] = useState<{
    dialog: ObjectDialog;
    document: EditorSession['document'];
    documentId: string | undefined;
  } | null>(null);
  const current =
    isEditable && opened && opened.document === document && opened.documentId === documentId;
  if (opened && !current) setOpened(null);
  const show = useCallback(
    (dialog: ObjectDialog) => setOpened({ dialog, document, documentId }),
    [document, documentId],
  );
  const close = useCallback(() => setOpened(null), []);
  return {
    dialog: current ? opened.dialog : null,
    open: isEditable ? show : ignore,
    close,
  };
}

function captionTextOf(state: EditorState): string {
  const found = findCaptionedAt(state);
  if (!found) return '';
  const caption = findCaptionNode(state.doc, found);
  return caption ? caption.node.textContent : String(found.node.attrs.caption ?? '');
}

function CaptionDialog({ view, labels, onClose }: DialogProps) {
  const [initial] = useState(() => captionTextOf(view.state));
  const [caption, setCaptionText] = useState(initial);
  return (
    <EditorModal
      view={view}
      onClose={onClose}
      data-dialog="caption"
      title={titleOf(labels.editCaption)}
      primaryAction={applying(view, { label: labels.applyAction, command: setCaption(caption) })}
    >
      {({ runPrimaryAction }) => (
        <TextField
          label={labels.caption}
          autoFocus
          tracksChanges={false}
          value={caption}
          onChange={setCaptionText}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            runPrimaryAction();
          }}
        />
      )}
    </EditorModal>
  );
}

type HostedKind = 'diagram' | 'abbreviation' | 'script' | 'linked-code' | 'symbol' | 'host';

// The dialogs that need what the host provides: its diagram editor, its glossary, its script runner, its code source,
// its symbols or its own registered dialogs. None while the host does not provide it, but the
// symbols, which default to the editor's.
function HostedDialog({
  dialog,
  shared,
  hosted,
}: {
  dialog: Extract<ObjectDialog, { kind: HostedKind }>;
  shared: DialogProps;
  hosted: Omit<ObjectDialogsProps, 'dialog' | 'view' | 'labels' | 'onClose'>;
}) {
  const { glossary, scripts: scriptRunner, codeSource, diagrams, feedback } = hosted.host ?? {};
  switch (dialog.kind) {
    case 'diagram':
      return diagrams ? (
        <DiagramDrawing {...shared} diagrams={diagrams} feedback={feedback} />
      ) : null;
    case 'abbreviation':
      return glossary ? <AbbreviationDialog {...shared} glossary={glossary} /> : null;
    case 'script':
      return scriptRunner ? (
        <ScriptDialog
          {...shared}
          runner={scriptRunner}
          template={hosted.template}
          nodeViews={hosted.nodeViews}
        />
      ) : null;
    case 'linked-code':
      return codeSource ? <LinkedCodeDialog {...shared} codeSource={codeSource} /> : null;
    case 'symbol':
      return <SymbolDialog {...shared} symbols={hosted.symbols ?? DEFAULT_SYMBOLS} />;
    case 'host': {
      const Dialog = hosted.dialogs?.[dialog.name];
      return Dialog ? <Dialog {...shared} data={dialog.data} /> : null;
    }
  }
}

function OpenDialog({
  dialog,
  view,
  labels,
  onClose,
  ...hosted
}: ObjectDialogsProps & { dialog: ObjectDialog; view: EditorView }) {
  const { assets, diagrams, references } = hosted.host ?? {};
  const shared = { view, labels, onClose };
  switch (dialog.kind) {
    case 'math':
      return <MathDialog {...shared} display={dialog.display} />;
    case 'figure':
      return (
        <FigureDialog
          {...shared}
          assets={assets}
          diagrams={diagrams}
          figureType={dialog.figureType}
        />
      );
    case 'figure-size':
      return <FigureResizeDialog {...shared} />;
    case 'link':
      return <LinkDialog {...shared} />;
    case 'reference':
      return (
        <ReferenceDialog
          {...shared}
          template={hosted.template}
          source={references}
          reference={dialog.reference}
        />
      );
    case 'reference-update':
      return <ReferenceUpdateDialog {...shared} template={hosted.template} />;
    case 'caption':
      return <CaptionDialog {...shared} />;
    case 'diagram':
    case 'abbreviation':
    case 'script':
    case 'linked-code':
    case 'symbol':
    case 'host':
      return <HostedDialog dialog={dialog} shared={shared} hosted={hosted} />;
  }
}

/** The editor's dialog that is open, for the view's selection. */
// Drawn again only when its props change, not with each state the editor shows.
export const ObjectDialogs = memo(function ObjectDialogs({
  dialog,
  view,
  ...props
}: ObjectDialogsProps) {
  if (!dialog || !view) return null;
  // Nothing shows while a dialog loads: the menu that opened it has closed, and the dialog takes
  // focus once it renders.
  // A dialog that fails to load closes, telling the writer, and loads again when it next opens.
  const { labels } = props;
  const feedback = props.host?.feedback;
  const failed = () => feedback?.notify({ tone: 'error', text: labels.dialogUnavailable });
  return (
    <DialogLoadFailed value={failed}>
      <Suspense fallback={null}>
        <OpenDialog {...props} dialog={dialog} view={view} />
      </Suspense>
    </DialogLoadFailed>
  );
});
