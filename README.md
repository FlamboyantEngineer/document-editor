# document-editor

A paginated, template-driven document editor for React, built on [`@flamboyantengineer/ui-components`](https://github.com/FlamboyantEngineer/ui-components).

- **An extension of the base component library.** Every generic control (buttons, fields, menus, dialogs, panels, trees) comes from `@flamboyantengineer/ui-components`, a peer dependency. This library adds the document model, the editing engine, page layout, templates and the editor's own components.
- **Unstyled.** Like the base library, components emit hook classes (`de-<component>`, `de-<component>__<slot>`) and data attributes and load no CSS. The host styles them.
- **Embeddable.** A host mounts the editor and passes adapters for identity, permissions, documents, templates, assets and optional services ([specs/HOST-ADAPTERS.md](specs/HOST-ADAPTERS.md)). The editor reads no globals, so several instances run on one page.
- **Fonts served by the host.** The pages are laid out with the Pretext text layout engine, measured from font files the host serves: pass a `fonts` adapter with `shaper` (harfbuzzjs's `harfbuzz.wasm`) and `files` (the template's faces) to show pages (DOCE-HOST-1.14.1). Without them the editor shows the document without pages, in the web layout and fallback fonts, with a banner saying why.
- **Templates included.** The template model, validation, inheritance, page metrics, sections and styles ship here, with the building blocks for a template editor.

The library is in early `0.x` development and has no release yet.

Upgrading an existing integration? Read the [migration guide](docs/MIGRATION.md) for [changed imports](docs/MIGRATION.md#editing-and-page-layout-imports), the coordinated room rollout, session API changes, layout requirements and file conversion defaults.

## Start here

The smallest working editor: an in-memory store with one empty document, a session that loads it and saves after each pause, and the editor showing it. A real host passes its own adapters in place of `createMemoryHost` ([specs/HOST-ADAPTERS.md](specs/HOST-ADAPTERS.md)).

```tsx
import {
  DocumentEditor,
  DocumentSessionBoundary,
  useDocumentSession,
} from '@flamboyantengineer/document-editor';
import { createMemoryHost, type FontsAdapter } from '@flamboyantengineer/document-editor/host';

const host = createMemoryHost({
  person: { id: 'ada', name: 'Ada Lovelace' },
  documents: [
    { id: 'notes', content: { formatVersion: 1, sections: [{ name: null, content: [] }] } },
  ],
});

// The font files the pages are measured and drawn with: harfbuzzjs's shaper and the template's
// faces (WOFF 1.0 or OpenType), from wherever the host serves them.
const bytes = (url: string) => fetch(url).then((response) => response.arrayBuffer());
const fonts: FontsAdapter = {
  load: async (families) => ({ ok: true, value: families }),
  shaper: async () => ({ ok: true, value: await bytes('/fonts/harfbuzz.wasm') }),
  files: async () => ({
    ok: true,
    value: {
      faces: [
        { family: 'Arial', weight: 400, style: 'normal', bytes: await bytes('/fonts/arimo.woff') },
      ],
      generics: { 'sans-serif': 'Arial', serif: 'Arial', monospace: 'Arial' },
    },
  }),
};

export function Notes() {
  const session = useDocumentSession({ host, documentId: 'notes', mode: 'store' });
  if (!session) return null;
  return (
    <DocumentSessionBoundary session={session}>
      {(props) => <DocumentEditor {...props} host={{ ...host, fonts }} toolbar menubar statusBar />}
    </DocumentSessionBoundary>
  );
}
```

`DocumentSessionBoundary` hands the editor its state, template, stored template pin, editing mode and author from the session. Most hosts then set these five props, and leave the rest of `DocumentEditorProps` at their defaults:

| Prop        | What it does                                                                                                                                                                         | Spec                                                                                  |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| `host`      | The host's adapters (DOCE-HOST-1.31): `fonts` serves the font files the pages are laid out with. Without it the document shows unpaged, in fallback fonts, with a banner saying why. | [DOCE-HOST-1.14](specs/HOST-ADAPTERS.md#doce-host-114---fonts)                        |
| `toolbar`   | Shows the formatting toolbar; options add the host's own items.                                                                                                                      | [DOCE-EDITOR-4.1](specs/DOCUMENT-EDITOR.md#doce-editor-41---toolbar)                  |
| `menubar`   | Shows File, Edit, View, Insert, Format and Tools above the toolbar.                                                                                                                  | [DOCE-EDITOR-4.10](specs/DOCUMENT-EDITOR.md#doce-editor-410---the-menubar)            |
| `statusBar` | Shows the page, word count, save status, zoom and mode below the document.                                                                                                           | [DOCE-EDITOR-5.5](specs/DOCUMENT-EDITOR.md#doce-editor-55---arranging-the-status-bar) |
| `comments`  | Shows comment threads and suggestions beside the pages, from the host's `comments` store and `identity`.                                                                             | [DOCE-EDITOR-3.3](specs/DOCUMENT-EDITOR.md#doce-editor-33---suggestions-and-comments) |

The other props, from side panels (`panels`) to the zoom, each name a spec in their doc comments; [specs/README.md](specs/README.md) lists the specs by area, and the labs (below) show each one working.

## Entry points

| Entry point                                      | Contents                                                                                    |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| `@flamboyantengineer/document-editor`            | React components and store sessions.                                                        |
| `@flamboyantengineer/document-editor/engine`     | Editing commands, plugins, document statistics and view-only decorations.                   |
| `@flamboyantengineer/document-editor/pagination` | Page layout, projections, font loading and page metrics.                                    |
| `@flamboyantengineer/document-editor/host`       | Host adapter contracts, capabilities and an in-memory host.                                 |
| `@flamboyantengineer/document-editor/model`      | The document schema and stored-markup helpers, safe to import on a server.                  |
| `@flamboyantengineer/document-editor/document`   | Operations on whole documents that need no editor view, safe on a server.                   |
| `@flamboyantengineer/document-editor/room`       | Shared document sessions and their React hook. Requires `@y/y` and `lib0`.                  |
| `@flamboyantengineer/document-editor/collab`     | The shared-room binding and the conversion a room server runs, safe on a server.            |
| `@flamboyantengineer/document-editor/import`     | Documents of other formats read into stored documents, and content composed into templates. |

`./model`, `./document`, `./host` and `./collab` read no DOM when they load ([specs/ENTRY-POINTS.md](specs/ENTRY-POINTS.md)); `test/node-entry.test.ts` imports them in Node to keep it so.

The package is ESM only. A CommonJS server on Node 22 can `require()` the server entries; with TypeScript it compiles them under `module: node20` (TypeScript 5.9 or later), since `module: node16` refuses to `require` an ES module. Such a server loads its own CommonJS copy of ProseMirror beside the library's ES module one, so it hands the library stored documents, not ProseMirror objects: every server job has a stored-file function in `./document` (FORMAT.md §9).

### Choosing a session

Store-only hosts keep `createDocumentSession({ host, documentId, mode: 'store' })` or `useDocumentSession` at the package root. They can omit both room peers.

For a shared room, install `@y/y@14.0.0-rc.23` and `lib0@1.0.0-rc.22` and supply `host.collaboration`. Replace `createDocumentSession({ host, documentId, mode: 'room' })` with `createRoomSession({ host, documentId })` from `@flamboyantengineer/document-editor/room`. That entry also exports `useRoomSession` for React and `RoomSessionOptions` for typed hosts. Pass `fieldKey` and `presence` there. Keep `autosaveDelay` on store sessions.

A host that previously passed a union of modes can choose the factory explicitly. This example requires the room peers because it supports both modes.

```ts
import { createDocumentSession, type SessionMode } from '@flamboyantengineer/document-editor';
import type { EditorHost } from '@flamboyantengineer/document-editor/host';
import { createRoomSession } from '@flamboyantengineer/document-editor/room';

function open(host: EditorHost, documentId: string, mode: SessionMode) {
  return mode === 'room'
    ? createRoomSession({ host, documentId })
    : createDocumentSession({ host, documentId, mode });
}
```

In React, mount separate store and room components so each calls one hook unconditionally. Both work with `DocumentSessionBoundary`. Applications can defer loading the room component until needed. The room entry loads its binding before it asks the host for a connection.

## Tested set

The library has no release yet, so a host installs it, the base component library and the collaboration tools from Git, by commit. `npm run check:consumer` packs the built package and installs it into an empty consumer beside the packages below with strict peers and no overrides, then installs again with `npm ci`. It checks npm’s installed UI resolution and, when present, the package’s `gitHead` after each install against the exact commit in the editor’s manifest. The check first installs a store-only consumer without the two room peers or the collaboration tools. Both consumers include KaTeX to exercise the editor's dynamic imports. They resolve the TypeScript declarations, run a session in Node and bundle it with Webpack and esbuild. The full check imports the packed client and server entries and requires one copy each of React, ProseMirror, Yjs, `lib0` and the base component library. CI runs it on every pull request.

| Package                                   | Tested                              |
| ----------------------------------------- | ----------------------------------- |
| `@flamboyantengineer/ui-components`       | the peer commit in `package.json`   |
| `@flamboyantengineer/collaboration-tools` | the commit pinned in `package.json` |
| `react`, `react-dom`                      | 19.2.7                              |
| `react-reconciler`                        | 0.33.0                              |
| `@handlewithcare/react-prosemirror`       | 3.3.0                               |
| `prosemirror-view`                        | 1.42.3                              |
| `@y/y`                                    | 14.0.0-rc.23                        |
| `lib0`                                    | 1.0.0-rc.22                         |

The text layout engine the pages are laid out with uses a fork of the Pretext layout library, `@chenglou/pretext`, a dependency pinned in `package.json` to a commit of FlamboyantEngineer/pretext, so it installs with the package at that commit, from that git repository, which a host needs read access to as for the other git pins; its module loads only when the option is on, but a host's bundler resolves it either way, and the check imports it from the consumer.

Equations on the engine's pages are laid out by MathJax 4 with the STIX Two font data (`@mathjax/src` and `@mathjax/mathjax-stix2-font`, dependencies that install with the package, Apache-2.0; the STIX Two outlines are under the SIL Open Font License 1.1). Their modules load only when equations are laid out, but a host's bundler resolves them either way. A host's bundler should map MathJax's `#default-font` import to `@mathjax/mathjax-stix2-font/mjs` (DOCE-HOST-1.14.4), since MathJax's SVG output imports its default font through it and no package setting can redirect it; without the mapping the build still works and the equations are the same, but MathJax's default font (New Computer Modern) is bundled beside STIX Two in the chunk loaded with the first equation (DOCE-PAGINATION-12.12).

`scripts/tested-set.json` holds the same set for the check. The editor requires the base component library at the exact Git commit in `peerDependencies`. Use that Git dependency in the host as well, since earlier UI commits report the same package version and may lack the clipboard, resize and confirmation APIs the editor uses. Release candidates and `prosemirror-view` use exact versions. The React binding and the base component library currently require `prosemirror-view` 1.42.3. Other peers use caret ranges.

To update a Git pin, change its commit in `package.json`. Keep the base component library's peer and development pins identical. Run `npm install --strict-peer-deps`, then `npm run check:consumer`.

## Develop

Node 22 is required.

```sh
npm ci
npm run check   # every gate: lint, format, types, references, specs, build and tests
```

### Labs

Labs are static demo pages in `labs/`, one per area of the editor, bundled from `labs/src/<name>.lab.ts(x)`. A toolbar at the top of each page picks the stylesheet (the bundled Reference stylesheet `labs/reference.css`, the shadcn/ui stylesheet `labs/shadcn.css`, none, or a URL) and the theme it writes on the root element; the choice carries from page to page.

```sh
npm run labs         # install and build what is out of date, then serve labs/ and print the URL
npm run build:labs   # bundle every lab into labs/build/; add `-- --dev --watch` to rebuild on save
npm run test:labs    # browser tests against the built labs
npm run test:perf    # performance harness: the budgets in specs/LABS.md, measured on the scale lab
```

`npm run labs` runs `npm ci` when `package-lock.json` changed since the last install and `npm run build:labs` when a lab source changed since the last build. `npm run labs -- --dry-run` lists those steps without running them; `npm run serve:labs` serves `labs/` as it is. Both launchers start at port 4183 and print the next available URL if that port is busy. Set `LABS_PORT` or pass `-- --port 4200` to start elsewhere. Use `-- --strict-port` to require an exact port. Browser tests use the configured port in strict mode.

[CONTRIBUTING.md](CONTRIBUTING.md) has the branch, versioning and source rules.

### Historical discussion

Hosts can add `versions.loadSnapshot` beside `load` to return the required
`{ content, threads, template }` bundle from one immutable revision. `template` is
fully resolved, including inherited parent and base settings, and captured when
the revision is recorded. Historical views use it directly without live template
lookups. Changed discussion or resolved template settings requires a new revision.

When supported, `versions.create` must capture supplied content, its original
pin, discussion and the resolved template in one host transaction; the returned
revision identifies the entire bundle. If that consistent commit is impossible,
return `conflict` without publishing a version. Session version saves always
supply `baseContent`, a detached copy of the body and template pin before the
async hook. Compare it atomically before any history or label change and return
`conflict` if a concurrent save changed the baseline. Direct adapter calls may
omit it for explicitly unconditional creation, without concurrent-save protection.
Room hosts capture from the same room state, never from an unrelated live request.

`getHistoricalEditorProps` supplies a read-only captured comment store for existing
panels and providers. Content-only legacy adapters show no historical discussion
and retain live resolution of their stored template pin; they do not guarantee
immutable presentation. Restore applies content and the original stored template
pin while preserving current discussion. It does not reinstate captured inherited
presentation: a floating pin keeps ordinary live resolution unless the host
explicitly materializes the captured settings.

### Optional reference presentation

The editor loads no CSS. To use the neutral lab presentation explicitly, import
`@flamboyantengineer/ui-components/reference.css`, then
`@flamboyantengineer/document-editor/reference.css`. Document presentation uses the
`document-reference` cascade layer; lab page layout is excluded. Hosts can instead
style the documented hooks themselves. Nothing the pages are laid out with is measured in the
browser, so a host stylesheet changes how the pages are drawn, never where they break, and the
pages are the same on every screen (DOCE-PAGINATION-10.10).

For the shadcn/ui look, import `@flamboyantengineer/ui-components/shadcn.css`, then
`@flamboyantengineer/document-editor/shadcn.css`, instead of the two reference sheets. It draws
with the page's shadcn/ui tokens (light, and dark under `.dark` or `data-theme="dark"`), gives the
editor's chrome the compact control scale and leaves the pages as paper.

### Linked spreadsheet captures

The optional `/host` helpers accept the structural output of a spreadsheet library's
`createLinkedSpreadsheetInsertion`, without a dependency on that library:

```ts
const embed = createLinkedSpreadsheetEmbed(capture, 'Summary');
insertEmbed(embed)(state, dispatch);
```

The standard persisted `embed` node owns selection, copying, deletion and locked
content. It stores source id, sheet and range in an opaque selection key, the captured
revision, and a stored table built from captured transport rows (`text`, `colspan`,
`rowspan`) used by history, export and print. Editor-specific node JSON and supplied
HTML are ignored. Formulas are never
calculated by this bridge. `createLinkedSpreadsheetAdapter(loadCapture)` connects a
host's authoritative capture loader to existing embed status and explicit `updateEmbed`;
refresh refuses read-only views and never runs automatically on historical content.

The supported ProseMirror integration uses `@handlewithcare/react-prosemirror` 3.3 with `prosemirror-view` exactly 1.42.3, as that binding requires. The development lock uses React 19.3.1. The packed-consumer check also verifies React 19.2.7. A newer view release requires upstream binding support before this package can claim compatibility.
