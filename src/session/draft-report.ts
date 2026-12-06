// Whether the reader's draft is kept, told in the session's status and, at the first draft the
// host cannot keep, once through the host's feedback (DOCE-SESSION-6.11).

import type { EditorHost, HostResult } from '../host/adapters.js';
import type { SessionStatus } from './status.js';
import type { WritableStore } from './value-store.js';

/** The texts a session tells the reader through the host's feedback. */
export interface SessionLabels {
  /** Told once when a draft of unsaved changes cannot be kept. */
  readonly draftNotKept: string;
}

export const DEFAULT_SESSION_LABELS: SessionLabels = {
  draftNotKept: 'Unsaved changes could not be kept as a draft on this device.',
};

/** Reports each draft write's outcome; `cleared` is a removal's, after the changes were saved. */
export interface DraftReport {
  kept: (result: HostResult<null>) => void;
  cleared: (result: HostResult<null>) => void;
}

export function createDraftReport(
  { host, labels }: { host: EditorHost; labels?: Partial<SessionLabels> | undefined },
  status: WritableStore<SessionStatus>,
): DraftReport {
  let told = false;
  const set = (draft: SessionStatus['draft']) => {
    if (status.get().draft !== draft) status.set({ ...status.get(), draft });
  };
  return {
    kept: (result) => {
      set(result.ok ? 'kept' : 'failed');
      if (result.ok || told) return;
      told = true;
      const text = labels?.draftNotKept ?? DEFAULT_SESSION_LABELS.draftNotKept;
      host.feedback?.notify({ tone: 'warning', text });
    },
    cleared: (result) => {
      if (result.ok) set(null);
    },
  };
}
