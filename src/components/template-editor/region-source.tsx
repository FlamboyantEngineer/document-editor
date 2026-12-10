// The HTML source of the header and the footer, each edited in a dialog with a code editor beside
// the in-place editing: the scope's own content, or the one it inherits while it has none, as the
// markup its blocks write. Applying reads the markup as pasted content is read, through the schema,
// so nothing the schema does not know survives, leaves out what only the body holds (a page break,
// a list, a footnote marker), and sets it as the scope's own content. A region
// that takes its parent's has no source of its own to edit.

import { Button } from '@flamboyantengineer/ui-components/button';
import { CodeGlyph } from '@flamboyantengineer/ui-components/core';
import { PropertyRow } from '@flamboyantengineer/ui-components/property-panel';
import { useState } from 'react';
import { isStoredTyped } from '../../model/format/format-records.js';
import { BODY_ONLY_NAMES, type BodyOnlyKind } from '../../model/format/region-content.js';
import type { StoredContent } from '../../model/index.js';
import type { JsonValue } from '../../utils/value-guards.js';
import type { RegionSourceDialog } from './region-source-dialog.js';
import type { Rows } from './template-rows.js';
import { isJsonList, jsonOf, settingAt } from './template-settings.js';

/** The text of the header's and footer's HTML source. */
export interface RegionSourceLabels {
  /** Names a region's source row and its button, by the region's name. */
  readonly regionSource: (region: string) => string;
  readonly regionSourceField: string;
  readonly applyRegionSource: string;
  /** Says what applying leaves out: content only the body holds, by its kinds. */
  readonly regionLeftOut: (kinds: readonly BodyOnlyKind[]) => string;
  readonly regionNames: Readonly<Record<RegionKey, string>>;
}

// Names joined as English lists them: `a`, `a and b`, `a, b and c`.
const listOf = (names: readonly string[]) =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`;

/** The English text of the header's and footer's HTML source. */
export const DEFAULT_REGION_SOURCE_LABELS: RegionSourceLabels = {
  regionSource: (region) => `${region} HTML`,
  regionSourceField: 'HTML',
  applyRegionSource: 'Apply',
  regionLeftOut: (kinds) =>
    `Applying leaves out what only the body holds: ${listOf(kinds.map((kind) => BODY_ONLY_NAMES[kind]))}.`,
  regionNames: { header: 'Header', footer: 'Footer' },
};

type RegionKey = 'header' | 'footer';

// The dialog, loaded on first use. It opens once loaded, drawn at once rather than suspended, so
// opening it waits only for the import.
type Dialog = typeof RegionSourceDialog;
let loadedDialog: Dialog | undefined;
const loadDialog = async (): Promise<Dialog> =>
  (loadedDialog ??= (await import('./region-source-dialog.js')).RegionSourceDialog);

// Whether a region's stored content is a list of stored nodes, each naming its type.
const isStoredContent = (value: JsonValue | undefined): value is JsonValue & StoredContent =>
  isJsonList(value) && value.every(isStoredTyped);

// The content a region shows: the scope's own, else the one it inherits.
function shownContent({ target }: Rows, key: RegionKey): StoredContent {
  const own = settingAt(target.own, [key, 'content']);
  const inherited = target.inherited ? settingAt(target.inherited, [key, 'content']) : undefined;
  const shown = own ?? inherited;
  return isStoredContent(shown) ? shown : [];
}

function RegionSourceRow({ context, region }: { context: Rows; region: RegionKey }) {
  const { labels, target, props } = context;
  // The document the dialog parses in, while it is open.
  const [owner, setOwner] = useState<Document | null>(null);
  const Dialog = loadedDialog;
  const name = labels.regionSource(labels.regionNames[region]);
  const inherits = settingAt(target.own, [region, 'inherit']) === true;
  return (
    <PropertyRow label={name}>
      <Button
        size="sm"
        variant="ghost"
        icon={CodeGlyph}
        label={name}
        tooltip={name}
        isDisabled={props.isDisabled === true || inherits}
        onPress={(event) => {
          const document = event.target.ownerDocument;
          void loadDialog().then(() => setOwner(document));
        }}
      />
      {owner && Dialog ? (
        <Dialog
          title={name}
          fieldLabel={labels.regionSourceField}
          applyLabel={labels.applyRegionSource}
          leftOutLabel={labels.regionLeftOut}
          content={shownContent(context, region)}
          owner={owner}
          onApply={(content) => target.set([region, 'content'], jsonOf(content))}
          onClose={() => setOwner(null)}
        />
      ) : null}
    </PropertyRow>
  );
}

/** The header's and footer's HTML source rows, at the end of the Header & footer section. */
export function RegionSourceRows({ context }: { context: Rows }) {
  return (
    <>
      <RegionSourceRow context={context} region="header" />
      <RegionSourceRow context={context} region="footer" />
    </>
  );
}
