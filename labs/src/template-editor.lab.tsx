// The template editor beside the document editor: each change to the template's settings restyles
// the document and lays its pages out again as it is made. The template inherits from the base
// template; its fields show the inherited values until it sets its own. The preview document shows
// every style the template sets, and each of its sections. The pages' headers and footers are the
// template's, edited in place. The settings panel's scope is held here: while the preview shows,
// picking a section scrolls the preview to it. The template's own `extensions.folder` is a host
// setting in an extension slot. Host options mark the template as never saved, fail its parent's
// load, disable the editor, put a table in the header and footer, and report renames; the fonts
// the font fields suggest are the lab's, and the code font fields the lab's monospace ones. "Save
// the template" stands for a host's save: without an id it says why under the id field and focuses
// it (`idError`, `idInputRef`). The state of the fields' drafts shows as the editor reports it
// (`onDraftsChange`). The scope picker can be hidden, as a host that draws the scopes itself does,
// and the scope left to the editor, starting at the template's first section (`defaultScope`).
// "Show as JSON" shows the template the editor holds, read only, beside it.

import { EditorState } from 'prosemirror-state';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  DocumentEditor,
  type DocumentEditorHandle,
  type DocumentLayout,
  TemplateEditor,
  type TemplateEditorProps,
  type TemplateScope,
  withRegionChange,
} from '../../src/components/index.js';
import { withElementIds } from '../../src/document/index.js';
import { createContents, createDocumentEditing, createProofing } from '../../src/engine/index.js';
import { createWordListProofer } from '../../src/host/index.js';
import {
  BASE_TEMPLATE,
  BASE_TEMPLATE_ID,
  createDocumentSchema,
  createTemplatePreview,
  type DocumentFile,
  readDocumentFile,
  resolveTemplateFile,
  type TemplateFile,
} from '../../src/model/index.js';
import { isString } from '../../src/utils/value-guards.js';
import { sampleDocument } from './lab-document.js';
import { markReadyWhenSettled } from './lab-ready.js';
import { LAB_FONTS } from './served-fonts.js';

const OWN: TemplateFile = {
  formatVersion: 1,
  id: 'lab-template',
  name: 'Lab template',
  parent: BASE_TEMPLATE_ID,
};

// The fonts the host offers in the font fields: the lab's served fonts, and Georgia, which the
// field-by-field template uses and the labs serve.
const FONTS = ['Geist', 'Source Serif', 'Atkinson Hyperlegible', 'Georgia'];
// The monospace fonts the host offers in the code font fields: the lab's served Cousine and a system font.
const CODE_FONTS = ['Cousine', 'Courier New'];

// The state of the editor's drafts, as it reports it: clean, pending or invalid.
type DraftState = Parameters<NonNullable<TemplateEditorProps['onDraftsChange']>>[0];

const resolve = (template: TemplateFile) =>
  resolveTemplateFile(template, {
    loadTemplate: (id) => (id === BASE_TEMPLATE_ID ? BASE_TEMPLATE : null),
    baseTemplateId: BASE_TEMPLATE_ID,
  });

// The document is proofed, so the status bar has its proofing menu.
const PROOFER = createWordListProofer({
  corrections: { teh: ['the'] },
  languages: [{ id: 'en-US', label: 'English (United States)' }],
});

// The template the plugins read, which the lab keeps up with the editor's.
const current = { template: resolve(OWN) };
const template = () => current.template;

function initialState(file?: DocumentFile): EditorState {
  const schema = createDocumentSchema();
  if (!file) {
    file = sampleDocument(['Scope', 'Interfaces', 'Timing']);
    file.sections[0]?.content.unshift({ type: 'contents', attrs: { kind: 'toc', depth: 2 } });
  }
  return EditorState.create({
    doc: withElementIds(readDocumentFile(file, schema).doc),
    plugins: [
      createContents({ template }),
      createProofing({ proofer: PROOFER, delay: 200, language: 'en-US' }),
      ...createDocumentEditing(schema, { template, author: () => 'lab' }),
    ],
  });
}

// The element id of the first block of the named section, which revealing the section shows.
function sectionElement(state: EditorState, name: TemplateScope): string | null {
  let id: string | null = null;
  state.doc.forEach((section) => {
    if (id !== null || name === null || section.attrs.sectionName !== name) return;
    section.descendants((node) => {
      if (id === null && node.isTextblock && isString(node.attrs.dataId)) {
        id = node.attrs.dataId;
      }
      return id === null;
    });
  });
  return id;
}

// The template with a paragraph and a table of two cells in its header and footer.
function withRegionTables(template: TemplateFile): TemplateFile {
  const cell = { type: 'tableCell', content: [{ type: 'paragraph' }] };
  const region = (name: string) => ({
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: name }] },
      { type: 'table', content: [{ type: 'tableRow', content: [cell, cell] }] },
    ],
  });
  return { ...template, header: region('Head'), footer: region('Foot') };
}

function Lab() {
  const [state, setState] = useState(() => initialState());
  const [own, setOwn] = useState<TemplateFile>(OWN);
  const [json, setJson] = useState(false);
  const [scope, setScope] = useState<TemplateScope>(null);
  const [previewing, setPreviewing] = useState(false);
  const [isNew, setIsNew] = useState(false);
  const [parentFails, setParentFails] = useState(false);
  const [isDisabled, setDisabled] = useState(false);
  const [report, setReport] = useState('none');
  const [drafts, setDrafts] = useState<DraftState>('clean');
  const [idError, setIdError] = useState<string | undefined>(undefined);
  const idInput = useRef<HTMLInputElement>(null);
  const [hidesScopePicker, setHidesScopePicker] = useState(false);
  // Whether the editor holds the scope itself, from the template's first section; each change
  // mounts the editor again, so it starts there.
  const [editorScope, setEditorScope] = useState<{ held: boolean; mount: number }>({
    held: false,
    mount: 0,
  });
  const saveTemplate = () => {
    if (!own.id) {
      setIdError('Give the template an id before saving it.');
      idInput.current?.focus();
      return;
    }
    setIdError(undefined);
    setReport(`Saved ${own.id}`);
  };
  const handle = useRef<DocumentEditorHandle>(null);
  // The section to show once the preview's pages are drawn.
  const reveal = useRef<TemplateScope>(null);
  useEffect(() => {
    const id = sectionElement(state, reveal.current);
    reveal.current = null;
    if (!id) return;
    // The new preview's pages are laid out over a few renders; the section shows once they settle.
    void handle.current
      ?.whenSettled()
      .then(() => handle.current?.revealElement(id, { behavior: 'instant' }));
  }, [state]);
  useEffect(() => {
    window.templateEditorLab = {
      layouts: () => handle.current?.debug.layoutStats()?.layouts ?? null,
      whenSettled: async () => {
        await handle.current?.whenSettled();
      },
    };
  }, []);
  const [zoom, setZoom] = useState(100);
  const [layout, setLayout] = useState<DocumentLayout>('page');
  const resolved = useMemo(() => resolve(own), [own]);
  useEffect(() => {
    current.template = resolved;
  }, [resolved]);
  return (
    <div className="lab-split">
      <div className="lab-template-panel">
        <label>
          <input
            type="checkbox"
            name="json"
            checked={json}
            onChange={(event) => setJson(event.currentTarget.checked)}
          />{' '}
          Show as JSON
        </label>
        <fieldset>
          <legend>Host options</legend>
          <label>
            <input
              type="checkbox"
              checked={isNew}
              onChange={(e) => setIsNew(e.currentTarget.checked)}
            />{' '}
            Never saved
          </label>{' '}
          <label>
            <input
              type="checkbox"
              checked={parentFails}
              onChange={(e) => setParentFails(e.currentTarget.checked)}
            />{' '}
            Parent fails to load
          </label>{' '}
          <label>
            <input
              type="checkbox"
              checked={isDisabled}
              onChange={(e) => setDisabled(e.currentTarget.checked)}
            />{' '}
            Disable the template editor
          </label>{' '}
          <label>
            <input
              type="checkbox"
              checked={hidesScopePicker}
              onChange={(e) => setHidesScopePicker(e.currentTarget.checked)}
            />{' '}
            Hide the scope picker
          </label>{' '}
          <label>
            <input
              type="checkbox"
              checked={editorScope.held}
              onChange={(e) => {
                const held = e.currentTarget.checked;
                setEditorScope(({ mount }) => ({ held, mount: mount + 1 }));
              }}
            />{' '}
            Editor holds the scope, from the first section
          </label>{' '}
          <button type="button" onClick={() => setOwn(withRegionTables)}>
            Put a table in the header and footer
          </button>{' '}
          <button type="button" onClick={saveTemplate}>
            Save the template
          </button>
          <p>
            Drafts:{' '}
            <output aria-label="Drafts" role="status">
              {drafts}
            </output>
          </p>
          <p>
            Template report:{' '}
            <output aria-label="Template report" role="status">
              {report}
            </output>
          </p>
        </fieldset>
        <button
          type="button"
          onClick={() => {
            setPreviewing(true);
            reveal.current = scope;
            setState(initialState(createTemplatePreview(resolved)));
          }}
        >
          Preview the template
        </button>
        {json ? <pre aria-label="Template JSON">{JSON.stringify(own, null, 2)}</pre> : null}
        <TemplateEditor
          key={editorScope.mount}
          template={own}
          resolved={resolved}
          onChange={(next) => {
            setOwn(next);
            if (next.id) setIdError(undefined);
          }}
          {...(editorScope.held ? { defaultScope: own.sections?.[0]?.name ?? null } : { scope })}
          onScopeChange={(next) => {
            setScope(next);
            const id = previewing ? sectionElement(state, next) : null;
            if (id) handle.current?.revealElement(id, { behavior: 'instant' });
          }}
          showScopePicker={!hidesScopePicker}
          idError={idError}
          idInputRef={idInput}
          codeFonts={CODE_FONTS}
          onDraftsChange={setDrafts}
          parentOptions={[{ id: BASE_TEMPLATE_ID, label: 'Base template' }]}
          parentError={parentFails ? 'The base template could not be loaded.' : undefined}
          isNew={isNew}
          isDisabled={isDisabled}
          fonts={FONTS}
          onSectionRename={(from, to) => setReport(`Renamed ${from} to ${to}`)}
          extensions={{
            rows: {
              identity: [
                { id: 'folder', label: 'Folder', path: ['folder'], kind: { type: 'text' } },
              ],
            },
          }}
        />
      </div>
      <DocumentEditor
        state={state}
        onStateChange={setState}
        handleRef={handle}
        template={resolved}
        layout={layout}
        onLayoutChange={setLayout}
        onRegionChange={(change) =>
          setOwn((template) => withRegionChange(template, change, resolve(template)))
        }
        zoom={zoom}
        onZoomChange={setZoom}
        toolbar
        isScrollable
        statusBar
        className="lab-document-editor"
        aria-label="Sample document"
        host={{ fonts: LAB_FONTS }}
      />
    </div>
  );
}

declare global {
  interface Window {
    /** The preview's layouts so far, which the browser tests count. */
    templateEditorLab?: { layouts(): number | null; whenSettled(): Promise<void> };
  }
}

const container = document.querySelector('#lab-editor');
if (container) {
  createRoot(container).render(<Lab />);
  markReadyWhenSettled();
}
