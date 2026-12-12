// The lists of contents a document editor draws unless its host installs its own: a contents
// plugin under the editor's template, with the kinds and labels the host gives, whose citations
// link where the host's references adapter says.

import type { Plugin } from 'prosemirror-state';
import { contentsKey } from '../../engine/contents.js';
import { receiptsKey } from '../../engine/dispatch-receipt.js';
import { type ContentsOptions, createContents } from '../../engine/index.js';
import type { EditorHost } from '../../host/index.js';
import type { TemplateFile } from '../../model/index.js';

/** The kinds of list and the labels a document editor's lists of contents take from its host. */
export type EditorContentsOptions = Pick<ContentsOptions, 'kinds' | 'labels'>;

/** What the editor's own contents plugin reads, as the editor has it now. */
interface ContentsSource {
  readonly template: TemplateFile;
  readonly contents?: EditorContentsOptions | undefined;
  readonly host?: Pick<Partial<EditorHost>, 'references'> | undefined;
}

/** The editor's contents plugin, reading the template and the references adapter as they are. */
export function editorContents(latest: { readonly current: ContentsSource }): Plugin {
  const { contents } = latest.current;
  return createContents({
    template: () => latest.current.template,
    kinds: contents?.kinds,
    labels: contents?.labels,
    citationHref: (citation) => latest.current.host?.references?.href?.(citation) ?? null,
  });
}

// Keep a host's contents plugin and the editing extension's dispatch receipts. Check
// the same way before scheduling a state update and when the host applies it.
export function lackedPlugins(plugins: readonly Plugin[], own: readonly Plugin[]): Plugin[] {
  return own.filter((plugin) => {
    const key = plugin.spec.key;
    if (key === contentsKey || key === receiptsKey)
      return !plugins.some((installed) => installed.spec.key === key);
    return !plugins.includes(plugin);
  });
}
