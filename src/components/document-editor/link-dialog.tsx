// The link dialog: the address of the link at the selection, selected so typing replaces it, or of
// a new one over the selected text, with removing it. It takes a whole web, mail or telephone
// address, as a reader can follow it, completing a bare web or mail address (`example.org/page`,
// `someone@example.org`); a word or a sentence typed by mistake is not one, nor is an address the
// document refuses to store, such as a `javascript:` one.

import type { DialogAction } from '@flamboyantengineer/ui-components/dialog';
import { TextField } from '@flamboyantengineer/ui-components/text-field';
import { useRef, useState } from 'react';
import { linkAt, setLink } from '../../engine/index.js';
import { safeHref } from '../../model/schema/dom-attributes.js';
import { isFunction } from '../../utils/value-guards.js';
import { runCommand } from './command-entries.js';
import { applying, type DialogProps, EditorModal, titleOf } from './dialog-parts.js';

// The schemes whose addresses name a host to reach.
const HOSTED = new Set(['http:', 'https:']);

// A host name of two or more labels ending in letters, with a port, before a path, a query, a
// fragment or the end: what a web address without its scheme starts with.
const BARE_HOST =
  /^(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+\p{L}{2,}(?::\d+)?(?:[/?#]|$)/u;
// A mail address without its scheme.
const BARE_MAIL = /^[^\s@/:]+@(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}$/u;

// The address a bare web or mail address stands for, with its scheme; any other text as it is.
function completed(address: string): string {
  if (BARE_MAIL.test(address)) return `mailto:${address}`;
  return BARE_HOST.test(address) ? `https://${address}` : address;
}

/**
 * The address to link to, trimmed and completed when bare (`example.org/page` to
 * `https://example.org/page`, `someone@example.org` to `mailto:someone@example.org`), or null when
 * the text typed is not a whole address.
 */
export function linkAddressOf(text: string): string | null {
  const address = completed(text.trim());
  if (!address || /\s/.test(address) || safeHref(address) === null) return null;
  try {
    const url = new URL(address);
    return HOSTED.has(url.protocol) && !url.hostname ? null : address;
  } catch {
    return null;
  }
}

/** The link dialog (DOCE-EDITOR-4.5). */
export function LinkDialog({ view, labels, onClose }: DialogProps) {
  const [initial] = useState(() => linkAt(view.state));
  const [href, setHref] = useState(initial ?? '');
  // The error shows once the writer asks for a text that is not an address, until they change it.
  const [refused, setRefused] = useState(false);
  // The address of a link being edited is selected once, as the field first takes focus.
  const selected = useRef(initial === null);
  const address = linkAddressOf(href);
  const apply: DialogAction = {
    label: labels.applyAction,
    isDisabled: !href.trim() || (address !== null && !setLink(address)(view.state)),
    onPress: (close) => {
      if (address === null) {
        setRefused(true);
        return;
      }
      close();
      runCommand(view, setLink(address));
    },
  };
  return (
    <EditorModal
      view={view}
      onClose={onClose}
      data-dialog="link"
      title={titleOf(initial === null ? labels.link : labels.editLink)}
      primaryAction={apply}
      secondaryAction={
        initial === null
          ? undefined
          : {
              ...applying(view, { label: labels.removeLink, command: setLink('') }),
              variant: 'secondary',
            }
      }
    >
      {({ runPrimaryAction }) => (
        <TextField
          label={labels.linkAddress}
          type="url"
          autoFocus
          tracksChanges={false}
          value={href}
          onChange={(next) => {
            setHref(next);
            setRefused(false);
          }}
          errorMessage={refused ? labels.linkAddressInvalid : undefined}
          onFocus={(event) => {
            const field = event.target as Partial<HTMLInputElement>;
            if (selected.current || !isFunction(field.select)) return;
            selected.current = true;
            field.select();
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            // The key stays in the dialog, rather than reaching the document focus returns to.
            event.preventDefault();
            runPrimaryAction();
          }}
        />
      )}
    </EditorModal>
  );
}
