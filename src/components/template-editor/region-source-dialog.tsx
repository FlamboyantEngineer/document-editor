// The dialog of a header's or footer's HTML source, loaded when it first opens: the content as the
// markup its blocks write, in a code editor, read back through the schema when applied, without
// the body-only content a page region cannot hold, which the dialog names while the markup has it.

import { Banner } from '@flamboyantengineer/ui-components/banner';
import { CodeEditor } from '@flamboyantengineer/ui-components/code-editor';
import { Dialog } from '@flamboyantengineer/ui-components/dialog';
import { useMemo, useState } from 'react';
import { readHtmlBlocks } from '../../model/format/html.js';
import type { BodyOnlyKind } from '../../model/format/region-body-only.js';
import { regionContentOf } from '../../model/format/region-content.js';
import { createDocumentSchema, type StoredContent, writeHtmlContent } from '../../model/index.js';

/** What the dialog shows and where its content goes. */
interface RegionSourceDialogProps {
  title: string;
  fieldLabel: string;
  applyLabel: string;
  /** Says what applying leaves out, by the kinds of body-only content the markup holds. */
  leftOutLabel: (kinds: readonly BodyOnlyKind[]) => string;
  /** Names the list tokens that must be corrected in the source. */
  listTokensLabel: (tokens: readonly string[]) => string;
  content: StoredContent;
  /** The document the button is in, whose implementation parses the markup inertly. */
  owner: Document;
  onApply: (content: StoredContent) => void;
  onClose: () => void;
}

/** The HTML of a region in a code editor, applied as stored content the schema reads. */
export function RegionSourceDialog({
  title,
  fieldLabel,
  applyLabel,
  leftOutLabel,
  listTokensLabel,
  content,
  owner,
  onApply,
  onClose,
}: RegionSourceDialogProps) {
  const [schema] = useState(createDocumentSchema);
  const [html, setHtml] = useState(() => writeHtmlContent(content, schema, owner));
  const read = useMemo(
    () => regionContentOf(readHtmlBlocks(html, schema, owner)),
    [html, schema, owner],
  );
  return (
    <Dialog
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      size="lg"
      title={title}
      primaryAction={{
        label: applyLabel,
        onPress: (close) => {
          onApply(read.content);
          close();
        },
      }}
    >
      {read.leftOut.length > 0 ? (
        <Banner tone="warning" description={leftOutLabel(read.leftOut)} />
      ) : null}
      {read.listTokens.length > 0 ? (
        <Banner tone="warning" description={listTokensLabel(read.listTokens)} />
      ) : null}
      <CodeEditor
        label={fieldLabel}
        language="html"
        autoFocus
        tracksChanges={false}
        size="lg"
        value={html}
        onChange={setHtml}
      />
    </Dialog>
  );
}
