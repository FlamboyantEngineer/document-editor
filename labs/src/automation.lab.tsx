// Automation on stored documents, as a host's server runs it for an agent, mimicked in the page
// over the in-memory host's store: the agent reads the stored document (`describeDocument`), sends
// a batch of edits against the revision it read (`applyStoredEdits`, checked by the schemas in
// `AUTOMATION_SCHEMAS`), directly or as suggestions, and the host saves the result and keeps the
// comment threads the batch opened. Another writer saving first makes the batch a conflict. The
// host also runs the document's scripts (`runStoredScripts`), decides its suggestions
// (`decideSuggestions`) and lists what changed since the save before (`compareVersions`). The
// stored-file readers answer a server's questions without an editor: the element with an id, the
// text, citations, reference targets, required sections and thread anchors; and the host moves the
// document to a stricter template or decides one suggestion on the stored file. The batches also
// replace, delete and re-attribute blocks and add a table of rows (`createStoredTable`); the stored-file
// tools (`automation-stored.tsx`) check and repair ids, change threads, read embeds, writers,
// authored content and the outline and find stale scripts; and the static render
// (`automation-render.tsx`) renders the stored document as a standalone page with the server's
// checks beside it.

import { EditorState } from 'prosemirror-state';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { DocumentEditor } from '../../src/components/index.js';
import {
  type Actor,
  applyStoredEdits,
  AUTOMATION_SCHEMAS,
  type AutomationEdit,
  compareVersions,
  createStoredTable,
  decideStoredSuggestions,
  decideSuggestions,
  describeDocument,
  type DocumentDescription,
  findStoredElement,
  getStoredText,
  listStoredCitations,
  listStoredTargets,
  listStoredThreadAnchors,
  listSuggestions,
  replaceTemplate,
  runStoredScripts,
  validateRequiredSections,
  withElementIds,
} from '../../src/document/index.js';
import { createDocumentEditing } from '../../src/engine/index.js';
import { createMemoryHost, type StoredDocument } from '../../src/host/index.js';
import {
  BASE_TEMPLATE,
  BASE_TEMPLATE_ID,
  createDocumentSchema,
  type DocumentFile,
  readDocumentFile,
  resolveTemplateFile,
  type TemplateFile,
  writeDocumentFile,
} from '../../src/model/index.js';
import { isString, type JsonValue } from '../../src/utils/value-guards.js';
import { parseJson } from '../../test/json.js';
import { isAutomationBatch } from './automation-batch.js';
import { RenderTools } from './automation-render.js';
import { StoredTools } from './automation-stored.js';
import { ChoiceSelect } from './choice-select.js';
import { chapter, text } from './lab-document.js';
import { markReadyWhenSettled } from './lab-ready.js';
import { checkLabScript, LAB_SCRIPT_VOCABULARY, runLabScript } from './lab-scripts.js';
import { LAB_FONTS } from './served-fonts.js';

const DOCUMENT_ID = 'spec';

// A template whose cover no writer or agent may edit.
const LAB_TEMPLATE: TemplateFile = {
  formatVersion: 1,
  id: 'automation',
  parent: BASE_TEMPLATE_ID,
  sections: [
    {
      name: 'cover',
      label: 'Cover',
      required: true,
      editable: false,
      content: [{ type: 'paragraph', content: [text('Issued by the systems group.')] }],
    },
    { name: 'body', label: 'Body', required: true },
  ],
};

const TEMPLATE = resolveTemplateFile(LAB_TEMPLATE, {
  loadTemplate: (id) => (id === BASE_TEMPLATE_ID ? BASE_TEMPLATE : null),
  baseTemplateId: BASE_TEMPLATE_ID,
});

// A stricter revision of the template, which also requires an appendix.
const STRICT_TEMPLATE = resolveTemplateFile(
  {
    ...LAB_TEMPLATE,
    id: 'automation-strict',
    sections: [
      ...(LAB_TEMPLATE.sections ?? []),
      { name: 'appendix', label: 'Appendix', required: true },
    ],
  },
  {
    loadTemplate: (id) => (id === BASE_TEMPLATE_ID ? BASE_TEMPLATE : null),
    baseTemplateId: BASE_TEMPLATE_ID,
  },
);

const SCHEMA = createDocumentSchema();

// A figure's image as the pages show it, and as a print server reaches it.
const svg = (fill: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="96" height="48"><rect width="96" height="48" fill="${fill}"/></svg>`)}`;
const SHOWN_IMAGE = svg('#3b82f6');
const PRINT_IMAGE = svg('#16a34a');
const printImage = (src: string) => (src === SHOWN_IMAGE ? PRINT_IMAGE : null);

// Who opened each thread a suggestion recording no writer is discussed in.
const THREAD_WRITERS = { c0ffee02: 'grace' };

const read = (file: DocumentFile) => readDocumentFile(file, SCHEMA, { unknown: 'keep' }).doc;

// The stored document at first, with element ids as the editor gives them.
function initialContent(): DocumentFile {
  const file: DocumentFile = {
    formatVersion: 1,
    template: { id: TEMPLATE.id, revision: null },
    sections: [
      { name: 'cover', editable: false, content: LAB_TEMPLATE.sections?.[0]?.content ?? [] },
      {
        name: 'body',
        content: [
          ...chapter('Scope'),
          ...chapter('Timing'),
          {
            type: 'script',
            attrs: { source: 'render.paragraph(`Status: ${document.blocks} blocks.`)' },
          },
          {
            type: 'script',
            attrs: { source: 'render.table("Signal | Limit", "Voltage | 28 V", "Current | 4 A")' },
          },
          {
            type: 'embed',
            attrs: { kind: 'data-set', source: 'tides-7', label: 'Tide table' },
            content: [{ type: 'paragraph', content: [text('High water at six.')] }],
          },
          {
            type: 'figure',
            attrs: { src: SHOWN_IMAGE, alt: 'Block diagram', width: 96, height: 48 },
            content: [{ type: 'caption', content: [text('Block diagram')] }],
          },
        ],
      },
    ],
  };
  const stored = writeDocumentFile(withElementIds(read(file)), { template: TEMPLATE });
  // A citation of the Timing heading, which the readers list.
  const body = stored.sections[1]?.content ?? [];
  const timing = body.find(
    (node) => node.type === 'heading' && node.content?.[0]?.text === 'Timing',
  );
  const target = isString(timing?.attrs?.id) ? timing.attrs.id : null;
  if (target) {
    body.push({
      type: 'paragraph',
      attrs: { id: 'c17ed000' },
      content: [
        text('See '),
        { type: 'text', text: 'Timing', marks: [{ type: 'reference', attrs: { target } }] },
      ],
    });
  }
  return stored;
}

const HOST = createMemoryHost({
  person: { id: 'ada', name: 'Ada Lovelace' },
  documents: [{ id: DOCUMENT_ID, content: initialContent() }],
  scripts: runLabScript,
  // What a script reads: how many blocks the document holds, so another writer's block makes the
  // output stale.
  scriptInputsKey: ({ document }) =>
    String(document.sections.reduce((sum, section) => sum + section.content.length, 0)),
  scriptVocabulary: LAB_SCRIPT_VOCABULARY,
  checkScript: checkLabScript,
});

const ACTORS: Record<Actor['kind'], Actor> = {
  agent: { id: 'lab-agent', kind: 'agent', session: 'lab-session' },
  human: { id: 'ada', kind: 'human' },
  system: { id: 'lab-system', kind: 'system' },
};

// The example batches, made from the description the agent read.
const EXAMPLE_BATCHES = {
  'Reword the first paragraph': ({ blocks }) => {
    const first = blocks.find((block) => block.type === 'paragraph' && block.section === 1);
    return first
      ? [
          {
            op: 'replaceText',
            at: { elementId: first.elementId, from: 0, to: 4, expect: first.text.slice(0, 4) },
            text: 'Every',
          },
        ]
      : [];
  },
  'Add a paragraph after the Timing heading': ({ blocks }) => {
    const timing = blocks.find((block) => block.type === 'heading' && block.text === 'Timing');
    return timing
      ? [
          {
            op: 'insertBlocks',
            after: timing.elementId,
            content: [
              { type: 'paragraph', content: [text('Timing is measured at the connector.')] },
            ],
          },
        ]
      : [];
  },
  'Replace the Scope paragraph': ({ blocks }) => {
    const scope = blocks.findIndex((block) => block.type === 'heading' && block.text === 'Scope');
    const next = blocks[scope + 1];
    return next && scope >= 0
      ? [
          {
            op: 'replaceBlock',
            elementId: next.elementId,
            content: [{ type: 'paragraph', content: [text('The scope covers every connector.')] }],
          },
        ]
      : [];
  },
  'Delete the paragraph after Timing': ({ blocks }) => {
    const timing = blocks.findIndex((block) => block.type === 'heading' && block.text === 'Timing');
    const next = blocks[timing + 1];
    return next && timing >= 0 ? [{ op: 'deleteBlock', elementId: next.elementId }] : [];
  },
  'Make the Timing heading level 2': ({ blocks }) => {
    const timing = blocks.find((block) => block.type === 'heading' && block.text === 'Timing');
    return timing ? [{ op: 'setAttrs', elementId: timing.elementId, attrs: { level: 2 } }] : [];
  },
  'Add a table of rows after Scope': ({ blocks }) => {
    const scope = blocks.find((block) => block.type === 'heading' && block.text === 'Scope');
    return scope
      ? [
          {
            op: 'insertBlocks',
            after: scope.elementId,
            content: [
              createStoredTable([
                [
                  { text: 'Connector', bold: true },
                  { text: 'Pins', bold: true },
                ],
                [{ text: 'J1' }, { text: '9' }],
                [{ text: 'Both carry the same shield.', colspan: 2 }],
              ]),
            ],
          },
        ]
      : [];
  },
  'Comment on the Scope heading': ({ blocks }) => {
    const scope = blocks.find((block) => block.type === 'heading' && block.text === 'Scope');
    return scope
      ? [{ op: 'comment', at: { elementId: scope.elementId }, text: 'Is the scope complete?' }]
      : [];
  },
  'Edit the locked cover (refused)': ({ blocks }) => {
    const cover = blocks.find((block) => block.section === 0);
    return cover
      ? [{ op: 'insertText', at: { elementId: cover.elementId, from: 0 }, text: 'Draft: ' }]
      : [];
  },
  'Expect text that is not there (refused)': ({ blocks }) => {
    const first = blocks.find((block) => block.type === 'paragraph' && block.section === 1);
    return first
      ? [{ op: 'deleteText', at: { elementId: first.elementId, from: 0, to: 4, expect: 'Nope' } }]
      : [];
  },
} satisfies Readonly<Record<string, (description: DocumentDescription) => AutomationEdit[]>>;

const EXAMPLES: ReadonlyMap<string, (description: DocumentDescription) => AutomationEdit[]> =
  new Map(Object.entries(EXAMPLE_BATCHES));

type ExampleName = string;

function Lab() {
  const [stored, setStored] = useState<StoredDocument | null>(null);
  const [previous, setPrevious] = useState<DocumentFile | null>(null);
  const [description, setDescription] = useState<DocumentDescription | null>(null);
  const [actor, setActor] = useState<Actor['kind']>('agent');
  const [mode, setMode] = useState<'direct' | 'suggest'>('suggest');
  const [example, setExample] = useState<ExampleName>('Reword the first paragraph');
  const [batch, setBatch] = useState('');
  const [result, setResult] = useState('');
  const [changes, setChanges] = useState<string[]>([]);
  const [threads, setThreads] = useState(0);
  const [counted, setCounted] = useState<'accepted' | 'rejected'>('accepted');
  const [generated, setGenerated] = useState(false);
  const [elementId, setElementId] = useState('');
  const [readerOutput, setReaderOutput] = useState('');

  const reload = useCallback(async () => {
    const loaded = await HOST.documents.load(DOCUMENT_ID);
    if (loaded.ok) setStored(loaded.value);
    return loaded.ok ? loaded.value : null;
  }, []);
  useEffect(() => {
    let live = true;
    void HOST.documents.load(DOCUMENT_ID).then((loaded) => {
      if (live && loaded.ok) setStored(loaded.value);
    });
    return () => {
      live = false;
    };
  }, []);

  // Saves content as the host's server would, keeping the content before for the comparison.
  const save = async (current: StoredDocument, content: DocumentFile, what: string) => {
    const saved = await HOST.documents.save(DOCUMENT_ID, {
      content,
      baseRevision: current.revision,
    });
    if (!saved.ok) {
      setResult(`${what}: the store refused the save (${saved.error.kind})`);
      return;
    }
    setPrevious(current.content);
    setResult(`${what}: saved as revision ${String(saved.value.sequence)}`);
    await reload();
  };

  const describe = () => {
    if (!stored) return;
    const described = describeDocument(stored, { schema: SCHEMA, template: TEMPLATE });
    setDescription(described);
    setBatch(JSON.stringify(EXAMPLES.get(example)?.(described) ?? [], null, 2));
  };
  const apply = async () => {
    const current = await reload();
    if (!current || !description) return;
    let edits: JsonValue;
    try {
      edits = parseJson(batch);
    } catch {
      setResult('The batch is not JSON');
      return;
    }
    if (!isAutomationBatch(edits)) {
      setResult('The batch is not a list of automation edits');
      return;
    }
    const applied = applyStoredEdits(current, edits, {
      schema: SCHEMA,
      template: TEMPLATE,
      revision: description.revision,
      actor: ACTORS[actor],
      mode,
    });
    if (!applied.ok) {
      setResult(`Refused (${applied.error.kind}): ${applied.error.message}`);
      return;
    }
    for (const thread of applied.value.threads) {
      await HOST.comments?.create(DOCUMENT_ID, {
        id: thread.id,
        quote: thread.quote,
        text: thread.text,
      });
    }
    const listed = await HOST.comments?.list(DOCUMENT_ID);
    if (listed?.ok) setThreads(listed.value.length);
    await save(current, applied.value.content, 'The batch');
  };
  const anotherWriterSaves = async () => {
    const current = await reload();
    if (!current) return;
    const content = structuredClone(current.content);
    content.sections.at(-1)?.content.push({
      type: 'paragraph',
      content: [text('A paragraph another writer added.')],
    });
    await save(current, content, 'Another writer');
  };
  // A suggestion that records no writer, in a thread another writer opened.
  const unattributedSuggestion = async () => {
    const current = await reload();
    if (!current) return;
    const content = structuredClone(current.content);
    content.sections.at(-1)?.content.push({
      type: 'paragraph',
      content: [
        text('Measured '),
        {
          ...text('twice'),
          marks: [{ type: 'insertion', attrs: { id: '5eed0001', thread: 'c0ffee02' } }],
        },
        text(' at the connector.'),
      ],
    });
    await save(current, content, 'A suggestion without its writer');
  };
  // Saves a change the stored-file tools make, or reports that there was none to make.
  const saveChange = async (change: (file: DocumentFile) => DocumentFile | null, what: string) => {
    const current = await reload();
    if (!current) return;
    const changed = change(current.content);
    if (changed) await save(current, changed, what);
    else setResult(`${what}: nothing to change`);
  };
  const show = <V,>(output: V) =>
    setReaderOutput(isString(output) ? output : JSON.stringify(output, null, 2));
  const runScripts = async () => {
    const current = await reload();
    if (!current || !HOST.scripts) return;
    const run = await runStoredScripts(current.content, { schema: SCHEMA, runner: HOST.scripts });
    if (run.failed.size > 0) {
      setResult(`Scripts failed: ${[...run.failed.values()].join('; ')}`);
      return;
    }
    await save(current, run.file, 'The scripts');
  };
  const decide = async (decision: 'accept' | 'reject') => {
    const current = await reload();
    if (!current) return;
    const tr = EditorState.create({ doc: read(current.content) }).tr;
    const report = decideSuggestions(tr, decision);
    if (!report || !tr.docChanged) {
      setResult('No suggestions to decide');
      return;
    }
    await save(current, writeDocumentFile(tr.doc, { template: TEMPLATE }), `Decided (${decision})`);
  };
  const compare = () => {
    if (!stored || !previous) {
      setChanges([]);
      return;
    }
    setChanges(
      compareVersions(read(previous), read(stored.content), {
        suggestions: counted,
        generated,
      }).map((change) => `${change.kind}: ${change.text || change.previousText || ''}`),
    );
  };

  // The readers, run on the stored file as a server would, without an editor.
  const readStored = <V,>(reader: (file: DocumentFile) => V) => {
    if (stored) setReaderOutput(JSON.stringify(reader(stored.content), null, 2));
  };
  const findElement = () =>
    readStored((file) => {
      const found = findStoredElement(file, elementId.trim());
      return found
        ? {
            type: found.node.type,
            path: found.path,
            section: found.section.name,
            parentId: found.parentId,
          }
        : `No element has the id ${elementId}`;
    });
  const moveToStrict = async () => {
    const current = await reload();
    if (!current) return;
    const moved = replaceTemplate(current.content, { schema: SCHEMA, template: STRICT_TEMPLATE });
    await save(current, moved, 'Moved to the strict template');
  };
  const acceptFirst = async () => {
    const current = await reload();
    if (!current) return;
    const first = listSuggestions(read(current.content))[0];
    if (!first) {
      setResult('No suggestions to decide');
      return;
    }
    const decided = decideStoredSuggestions(current.content, {
      schema: SCHEMA,
      decision: 'accept',
      ids: [first.id],
    });
    await save(current, decided.file, `Accepted ${decided.decided.join(', ')}`);
  };

  // The stored document as the reader sees it, read again on each save.
  const view = useMemo(
    () =>
      stored &&
      EditorState.create({
        doc: read(stored.content),
        plugins: createDocumentEditing(SCHEMA, { template: () => TEMPLATE }),
      }),
    [stored],
  );
  const suggestions = view ? listSuggestions(view.doc).length : 0;
  return (
    <>
      <div className="lab-controls">
        <fieldset>
          <legend>Agent</legend>
          <label>
            Actor{' '}
            <ChoiceSelect
              value={actor}
              choices={[
                ['agent', 'Agent'],
                ['human', 'Person'],
                ['system', 'System'],
              ]}
              onChange={(choice) => setActor(choice)}
            />
          </label>{' '}
          <label>
            Edits{' '}
            <ChoiceSelect
              value={mode}
              choices={[
                ['suggest', 'As suggestions'],
                ['direct', 'Directly'],
              ]}
              onChange={(choice) => setMode(choice)}
            />
          </label>{' '}
          <label>
            Example batch{' '}
            <select value={example} onChange={(event) => setExample(event.currentTarget.value)}>
              {[...EXAMPLES.keys()].map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>{' '}
          <button type="button" onClick={describe}>
            Read the document
          </button>
          <div>
            <label>
              Batch{' '}
              <textarea
                rows={8}
                cols={70}
                value={batch}
                onChange={(event) => setBatch(event.currentTarget.value)}
              />
            </label>
          </div>
          <button type="button" disabled={!description} onClick={() => void apply()}>
            Send the batch
          </button>
          <output aria-label="Read revision">
            {description
              ? `Read revision ${description.revision}: ${String(description.blocks.length)} blocks, ${String(description.sections.filter((section) => !section.editable).length)} locked sections`
              : 'Not read yet'}
          </output>
        </fieldset>
        <fieldset>
          <legend>Host</legend>
          <button type="button" onClick={() => void anotherWriterSaves()}>
            Another writer saves
          </button>{' '}
          <button type="button" onClick={() => void unattributedSuggestion()}>
            Add a suggestion without its writer
          </button>{' '}
          <button type="button" onClick={() => void runScripts()}>
            Run the scripts
          </button>{' '}
          <button type="button" onClick={() => void decide('accept')}>
            Accept every suggestion
          </button>{' '}
          <button type="button" onClick={() => void decide('reject')}>
            Reject every suggestion
          </button>{' '}
          <label>
            Suggestions count as{' '}
            <ChoiceSelect
              value={counted}
              choices={[
                ['accepted', 'Accepted'],
                ['rejected', 'Rejected'],
              ]}
              onChange={(choice) => setCounted(choice)}
            />
          </label>{' '}
          <label>
            <input
              type="checkbox"
              checked={generated}
              onChange={(event) => setGenerated(event.currentTarget.checked)}
            />{' '}
            Count generated values as changes
          </label>{' '}
          <button type="button" onClick={compare}>
            Compare with the save before
          </button>
          <output aria-label="Host result">{result}</output>
          <p>
            Stored revision {stored?.sequence ?? '…'} · {suggestions} suggestions · {threads}{' '}
            comment threads
          </p>
          <ul aria-label="Changes since the save before">
            {changes.map((change, index) => (
              <li key={`${String(index)}-${change}`}>{change}</li>
            ))}
          </ul>
          <details>
            <summary>Schemas the host offers an agent</summary>
            <pre tabIndex={0}>{JSON.stringify(AUTOMATION_SCHEMAS, null, 2)}</pre>
          </details>
        </fieldset>
        <fieldset>
          <legend>Stored-file readers</legend>
          <label>
            Element id{' '}
            <input
              value={elementId}
              onChange={(event) => setElementId(event.currentTarget.value)}
            />
          </label>{' '}
          <button type="button" onClick={findElement}>
            Find the element
          </button>{' '}
          <button type="button" onClick={() => readStored((file) => getStoredText(file, SCHEMA))}>
            Read the text
          </button>{' '}
          <button type="button" onClick={() => readStored(listStoredCitations)}>
            List the citations
          </button>{' '}
          <button
            type="button"
            onClick={() =>
              readStored((file) => listStoredTargets(file, { schema: SCHEMA, template: TEMPLATE }))
            }
          >
            List the reference targets
          </button>{' '}
          <button
            type="button"
            onClick={() => readStored((file) => validateRequiredSections(file, STRICT_TEMPLATE))}
          >
            Check against the strict template
          </button>{' '}
          <button type="button" onClick={() => readStored(listStoredThreadAnchors)}>
            List the thread anchors
          </button>{' '}
          <button type="button" onClick={() => void moveToStrict()}>
            Move to the strict template
          </button>{' '}
          <button type="button" onClick={() => void acceptFirst()}>
            Accept the first suggestion only
          </button>
        </fieldset>
        {HOST.scripts ? (
          <StoredTools
            stored={stored}
            previous={previous}
            schema={SCHEMA}
            template={TEMPLATE}
            runner={HOST.scripts}
            threadWriters={THREAD_WRITERS}
            save={saveChange}
            show={show}
          />
        ) : null}
        <RenderTools
          stored={stored}
          schema={SCHEMA}
          template={TEMPLATE}
          printImage={printImage}
          show={show}
        />
        <section aria-label="Reader output">
          <pre tabIndex={0}>{readerOutput}</pre>
        </section>
      </div>
      {stored && view ? (
        <DocumentEditor
          key={stored.revision}
          state={view}
          onStateChange={() => undefined}
          template={stored.content.template?.id === STRICT_TEMPLATE.id ? STRICT_TEMPLATE : TEMPLATE}
          isEditable={false}
          aria-label="Stored document"
          host={{ fonts: LAB_FONTS }}
        />
      ) : null}
    </>
  );
}

const container = document.querySelector('#lab-editor');
if (container) {
  createRoot(container).render(<Lab />);
  markReadyWhenSettled();
}
