// The text of the history pane and of the banner over a historical view.
import type { VersionSetting } from '../../engine/version-settings.js';
import type { DocumentVersion } from '../../host/adapters.js';
import type { TemplatePin } from '../../model/format/template-format.js';
import { DEFAULT_REVISION_LABELS, type RevisionLabels } from './revision-labels.js';

/** The text the history pane and the historical view's banner show. */
export interface DocumentHistoryLabels extends RevisionLabels {
  /** Names the history. */
  readonly history: string;
  readonly saveVersion: string;
  /** The dialog that names a new version. */
  readonly saveVersionTitle: string;
  readonly versionName: string;
  readonly save: string;
  /** Shown instead of the history to a reader who may not open it. */
  readonly noHistory: string;
  /** A version's title: its name, or `savedTime`, when it was saved in the provider's locale and zone. */
  readonly versionTitle: (version: DocumentVersion, savedTime: string) => string;
  /** A line about what a version keeps beside its content, or null. */
  readonly versionSummary: (version: DocumentVersion) => string | null;
  /** The banner over a version shown in place of the document. */
  readonly viewing: (title: string) => string;
  /** The banner over two versions compared. */
  readonly comparing: (older: string, newer: string) => string;
  /** Tells which template the version shown pins. */
  readonly pinnedTemplate: (pin: TemplatePin) => string;
  /** Names the settings two versions compared hold otherwise, or null for none (DOCE-VERSIONS-5.4). */
  readonly changedSettings: (settings: readonly VersionSetting[]) => string | null;
  readonly returnToCurrent: string;
}

// A setting's name as the banner says it.
const SETTING_NAMES = {
  language: 'language',
  direction: 'text direction',
  values: 'variable texts',
  sectionName: 'name',
  editable: 'editing',
  sectionCssVars: 'styles',
  pageHeader: 'header',
  pageFooter: 'footer',
} as const satisfies Record<VersionSetting['name'], string>;

function settingText(setting: VersionSetting): string {
  const name = SETTING_NAMES[setting.name];
  if (setting.place === 'document') return `document ${name}`;
  const section = setting.sectionName ?? String((setting.section ?? 0) + 1);
  return `section ${section} ${name}`;
}

const plural = (count: number, one: string) => `${String(count)} ${one}${count === 1 ? '' : 's'}`;

/** The history's labels unless the host gives its own. */
export const DEFAULT_HISTORY_LABELS: DocumentHistoryLabels = {
  ...DEFAULT_REVISION_LABELS,
  history: 'Versions',
  saveVersion: 'Save version…',
  saveVersionTitle: 'Save version',
  versionName: 'Name',
  save: 'Save',
  noHistory: 'You cannot open this document’s versions.',
  versionTitle: (version, savedTime) => version.label ?? savedTime,
  versionSummary: (version) => {
    const parts = [
      version.detail?.trim() || null,
      version.template ? `Template ${version.template.id}` : null,
      version.threads === undefined ? null : plural(version.threads, 'comment thread'),
    ].filter((part) => part !== null);
    return parts.length ? parts.join(' · ') : null;
  },
  viewing: (title) => `Viewing ${title}`,
  comparing: (older, newer) => `Comparing ${older} with ${newer}`,
  pinnedTemplate: (pin) =>
    `Shown with template ${pin.id}${pin.revision ? ` at ${pin.revision}` : ''}`,
  changedSettings: (settings) =>
    settings.length ? `Settings changed: ${settings.map(settingText).join(', ')}` : null,
  returnToCurrent: 'Return to the current version',
};
