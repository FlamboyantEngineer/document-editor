// A document's named versions and history on the in-memory host: the history pane lists the
// versions, automatic ones folded under named ones; the reader saves and names a version, views one
// in place of the document with the template it pins, compares two, restores one, and returns to
// the document with the markup and comments they had before the view. The host's options: a
// version viewed as soon as it is picked (`viewOnPick`), and a hook that sees each named version
// before it is saved (`beforeVersion`), adding the reviewer to its name or saving none.
// Each row also offers the host's own action, Branch from here, which the lab reports.

import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  DocumentEditor,
  DocumentHistory,
  DocumentHistoryBanner,
  getHistoricalEditorProps,
  useDocumentSession,
  useDocumentVersions,
  useSessionValue,
} from '../../src/components/index.js';
import { createMemoryHost, FULL_CAPABILITIES } from '../../src/host/index.js';
import type { DocumentFile, TemplateFile } from '../../src/model/index.js';
import type {
  DocumentSession,
  DocumentVersions,
  DocumentVersionsOptions,
} from '../../src/session/index.js';
import { ChoiceSelect } from './choice-select.js';
import { heading, text } from './lab-document.js';
import { markReadyWhenSettled } from './lab-ready.js';
import { LAB_FONTS } from './served-fonts.js';

const DOCUMENT_ID = 'lab';

const REPORT: TemplateFile = { formatVersion: 1, id: 'report', name: 'Report' };

const file = (rule: string, pinned: boolean, language: string | null = null): DocumentFile => ({
  formatVersion: 1,
  template: pinned ? { id: 'report' } : null,
  language,
  sections: [
    {
      name: null,
      content: [
        { ...heading(1, 'Scope'), attrs: { level: 1, id: 'a0000001' } },
        { type: 'paragraph', attrs: { id: 'a0000002' }, content: [text(rule)] },
      ],
    },
  ],
});

const HOST = createMemoryHost({
  person: { id: 'ada', name: 'Ada Lovelace' },
  templates: [REPORT],
  documents: [
    {
      id: DOCUMENT_ID,
      content: file('The system shall report each fault within one second.', true),
    },
  ],
});

// A history of four saved states: an automatic save and a named one, both pinned to the report
// template, then two automatic saves without it, the last the one the document opens at, whose
// language is set, so comparing it with an earlier one names that setting.
async function saveHistory() {
  const saves = [
    { words: 'within one second of detecting it', pinned: true },
    { words: 'within two seconds', pinned: false },
    { words: 'within two seconds of detecting it', pinned: false, language: 'en-GB' },
  ];
  for (const [index, { words, pinned, language }] of saves.entries()) {
    await HOST.documents.save(DOCUMENT_ID, {
      content: file(`The system shall report each fault ${words}.`, pinned, language),
      baseRevision: `rev-${String(index + 1)}`,
    });
  }
  await HOST.versions?.rename?.(DOCUMENT_ID, 'rev-2', 'First draft');
}

type Markup = 'all' | 'final';

// What the host does with a named version before it is saved.
type BeforeVersion = 'save' | 'sign' | 'refuse';

// The choice the hook reads, since the versions keep the hook they were opened with.
const CHOSEN = { current: 'save' as BeforeVersion };

const beforeVersion: NonNullable<DocumentVersionsOptions['beforeVersion']> = (version) => {
  if (CHOSEN.current === 'refuse') return null;
  if (CHOSEN.current === 'save') return version;
  return { ...version, label: `${version.label ?? 'Unnamed'} (reviewed by Ada)` };
};

// The host's options for the history.
interface HostOptions {
  viewOnPick: boolean;
  beforeVersion: BeforeVersion;
}

function HostControls({
  options,
  onChange,
}: {
  options: HostOptions;
  onChange: (options: HostOptions) => void;
}) {
  return (
    <fieldset>
      <legend>Host</legend>
      <label>
        <input
          type="checkbox"
          checked={options.viewOnPick}
          onChange={(event) => onChange({ ...options, viewOnPick: event.target.checked })}
        />{' '}
        View on pick
      </label>{' '}
      <label>
        Before a named version{' '}
        <ChoiceSelect
          value={options.beforeVersion}
          choices={[
            ['save', 'Save it as named'],
            ['sign', 'Add the reviewer to its name'],
            ['refuse', 'Save none'],
          ]}
          onChange={(choice) => onChange({ ...options, beforeVersion: choice })}
        />
      </label>
    </fieldset>
  );
}

// What the reader has beside the document, which a historical view keeps until they return.
interface ReaderSettings {
  markup: Markup;
  comments: boolean;
}

function Settings({
  settings,
  onChange,
}: {
  settings: ReaderSettings;
  onChange: (settings: ReaderSettings) => void;
}) {
  return (
    <fieldset>
      <legend>Reader</legend>
      <label>
        Markup{' '}
        <ChoiceSelect
          value={settings.markup}
          choices={[
            ['all', 'All markup'],
            ['final', 'Final'],
          ]}
          onChange={(choice) => onChange({ ...settings, markup: choice })}
        />
      </label>{' '}
      <label>
        <input
          type="checkbox"
          checked={settings.comments}
          onChange={(event) => onChange({ ...settings, comments: event.target.checked })}
        />{' '}
        Comments
      </label>
    </fieldset>
  );
}

function History({
  session,
  versions,
  host,
}: {
  session: DocumentSession;
  versions: DocumentVersions<ReaderSettings>;
  host: { options: HostOptions; onChange: (options: HostOptions) => void };
}) {
  const [settings, setSettings] = useState<ReaderSettings>({ markup: 'all', comments: true });
  const [branched, setBranched] = useState<string | null>(null);
  const document = useSessionValue(session.document);
  const view = useSessionValue(versions.view);
  if (!document) return <p>Opening the document…</p>;
  const shown = view ? getHistoricalEditorProps(versions, { view }) : null;
  return (
    <div className="lab-layout">
      <div>
        <Settings settings={settings} onChange={setSettings} />
        <HostControls options={host.options} onChange={host.onChange} />
        <output aria-label="Showing">
          {view ? view.version.version.revision : 'The document'}
        </output>{' '}
        <output aria-label="Reader settings">
          {`${settings.markup} markup, comments ${settings.comments ? 'shown' : 'hidden'}`}
        </output>{' '}
        <output aria-label="Template shown">{(shown?.template ?? document.template).id}</output>{' '}
        <output aria-label="Branched from">{branched ?? 'No branch'}</output>
        <DocumentHistoryBanner versions={versions} onReturn={setSettings} />
        <DocumentEditor
          {...(shown ?? {
            state: document.state,
            onStateChange: session.update,
            template: document.template,
            isEditable: true,
          })}
          markup={view ? 'final' : settings.markup}
          aria-label="Sample document"
          host={{ fonts: LAB_FONTS }}
        />
      </div>
      <aside>
        <DocumentHistory
          versions={versions}
          capabilities={FULL_CAPABILITIES}
          returnTo={settings}
          onReturn={setSettings}
          viewOnPick={host.options.viewOnPick}
          versionActions={({ version }) => [
            {
              id: 'branch',
              label: 'Branch from here',
              onAction: () => setBranched(version.revision),
            },
          ]}
          host={{ identity: HOST.identity }}
        />
      </aside>
    </div>
  );
}

function Lab() {
  const [options, setOptions] = useState<HostOptions>({ viewOnPick: false, beforeVersion: 'save' });
  const session = useDocumentSession({
    host: HOST,
    documentId: DOCUMENT_ID,
    mode: 'store',
    autosaveDelay: 800,
  });
  useEffect(() => {
    CHOSEN.current = options.beforeVersion;
  }, [options.beforeVersion]);
  const versions = useDocumentVersions<ReaderSettings>({ host: HOST, session, beforeVersion });
  if (!session || versions === null) return null;
  return <History session={session} versions={versions} host={{ options, onChange: setOptions }} />;
}

const container = document.querySelector('#lab-editor');
if (container) {
  await saveHistory();
  createRoot(container).render(<Lab />);
  markReadyWhenSettled();
}
