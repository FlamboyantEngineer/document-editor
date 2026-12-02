// Version comparison corner cases (`?case=`, from version-cases.ts): the newer version of each
// shown with its changes from the older, in markup or as bars (`?display=bars`), in the page or web
// layout (`?layout=web`), with the counts by kind above it.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { DocumentEditor } from '../../src/components/index.js';
import {
  createDocumentEditing,
  versionChangeCounts,
  type VersionChangeDisplay,
} from '../../src/engine/index.js';
import {
  BASE_TEMPLATE,
  BASE_TEMPLATE_ID,
  createDocumentSchema,
  readDocumentFile,
  resolveTemplateFile,
} from '../../src/model/index.js';
import { markReadyWhenSettled } from './lab-ready.js';
import { LAB_FONTS } from './served-fonts.js';
import { VERSION_CASES } from './version-cases.js';

const TEMPLATE = resolveTemplateFile(BASE_TEMPLATE, {
  loadTemplate: (id) => (id === BASE_TEMPLATE_ID ? BASE_TEMPLATE : null),
  baseTemplateId: BASE_TEMPLATE_ID,
});
const SCHEMA = createDocumentSchema();

const params = new URLSearchParams(window.location.search);
const NAMES = Object.keys(VERSION_CASES);
const NAME = NAMES.find((name) => name === params.get('case')) ?? NAMES[0] ?? '';
const CASE = VERSION_CASES[NAME];
const DISPLAY: VersionChangeDisplay = params.get('display') === 'bars' ? 'bars' : 'markup';

// The lab's own address with one parameter set.
function linkTo(name: string, value: string) {
  const next = new URLSearchParams(params);
  next.set(name, value);
  return `?${next.toString()}`;
}

function Lab() {
  const [state, setState] = useState(() =>
    EditorState.create({
      doc: readDocumentFile(CASE?.newer ?? { formatVersion: 1, sections: [] }, SCHEMA).doc,
      plugins: createDocumentEditing(SCHEMA, { template: () => TEMPLATE, author: () => 'ada' }),
    }),
  );
  const [older] = useState<ProseMirrorNode | null>(() =>
    CASE ? readDocumentFile(CASE.older, SCHEMA).doc : null,
  );
  const counts = versionChangeCounts(state);
  return (
    <div>
      <nav aria-label="Cases">
        {NAMES.map((name) => (
          <a
            key={name}
            href={linkTo('case', name)}
            aria-current={name === NAME ? 'page' : undefined}
          >
            {name}
          </a>
        ))}
      </nav>
      <output aria-label="Changes">
        {`${String(counts.total)} changes: ${(
          ['insertion', 'deletion', 'modification', 'formatting', 'move'] as const
        )
          .map((kind) => `${kind} ${String(counts[kind])}`)
          .join(', ')}`}
      </output>
      <DocumentEditor
        fonts={LAB_FONTS}
        state={state}
        onStateChange={setState}
        template={TEMPLATE}
        author="ada"
        compare={
          older
            ? {
                previous: older,
                display: DISPLAY,
                ...(CASE?.suggestions ? { suggestions: CASE.suggestions } : {}),
              }
            : null
        }
        layout={params.get('layout') === 'web' ? 'web' : 'page'}
        aria-label="Compared document"
      />
    </div>
  );
}

const container = document.querySelector('#lab-editor');
if (container) {
  createRoot(container).render(<Lab />);
  markReadyWhenSettled();
}
