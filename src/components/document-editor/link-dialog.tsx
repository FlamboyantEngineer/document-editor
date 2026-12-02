// The link dialog: the address of the link at the selection, or of a new one over the selected
// text, with removing it. It takes a whole web, mail or telephone address, as a reader can follow
// it; a word or a sentence typed by mistake is not one, nor is an address the document refuses to
// store, such as a `javascript:` one.

import type { DialogAction } from '@flamboyantengineer/ui-components/dialog';
import { TextField } from '@flamboyantengineer/ui-components/text-field';
import { useState } from 'react';
import { linkAt, setLink } from '../../engine/index.js';
import { safeHref } from '../../model/schema/dom-attributes.js';
import { applying, type DialogProps, EditorModal, titleOf } from './dialog-parts.js';
import { runCommand } from './table-actions.js';

// The schemes whose addresses name a host to reach.
const HOSTED = new Set(['http:', 'https:']);

/** The address to link to, trimmed, or null when the text typed is not a whole address. */
export function linkAddressOf(text: string): string | null {
  const address = text.trim();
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
