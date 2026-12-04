// The text of File > Export and File > Print: the entries, and what the reader is told as an export
// or a print runs.

import type { HostError } from '../../host/index.js';

/** The text of File > Export and File > Print. */
export interface ExportLabels {
  /** Names File > Print, which opens the host's print. */
  readonly print: string;
  /** Told when a print fails, with the host's reason. */
  readonly printFailed: (error: HostError) => string;
  /** Names File > Export's submenu. */
  readonly exportMenu: string;
  /** Told when an export starts, by its label. */
  readonly exportStarted: (label: string) => string;
  /** Told when an export ends with its file made. */
  readonly exportDone: (label: string) => string;
  /** Told when an export fails, with the host's reason. */
  readonly exportFailed: (label: string, error: HostError) => string;
}

export const DEFAULT_EXPORT_LABELS: ExportLabels = {
  print: 'Print…',
  printFailed: (error) => `Printing failed${error.message ? `: ${error.message}` : ''}`,
  exportMenu: 'Export',
  exportStarted: (label) => `Exporting ${label}…`,
  exportDone: (label) => `${label} export is ready`,
  exportFailed: (label, error) =>
    `${label} export failed${error.message ? `: ${error.message}` : ''}`,
};
