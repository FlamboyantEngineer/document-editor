// The editor's dialogs, pickers and panes load on first use (DOCE-ENTRY-2.2).

import {
  type ComponentType,
  createContext,
  lazy,
  Suspense,
  use,
  useEffect,
  useRef,
  useState,
} from 'react';
import { useEditorPart } from './editor-store.js';
import { DEFAULT_SHELL_LABELS } from './shell-labels.js';

/** Tells the writer a dialog could not load; the editor around the dialogs provides it. */
export const DialogLoadFailed = createContext<() => void>(() => undefined);

function FailedDialog({ onClose }: { readonly onClose: () => void }) {
  const failed = use(DialogLoadFailed);
  const reported = useRef(false);
  useEffect(() => {
    if (reported.current) return;
    reported.current = true;
    failed();
    onClose();
  }, [failed, onClose]);
  return null;
}

function Unavailable() {
  const message = useEditorPart(({ labels }) => labels.surfaceUnavailable);
  return <span role="alert">{message ?? DEFAULT_SHELL_LABELS.surfaceUnavailable}</span>;
}

/** Share a successful load across openings, but retry a failed import on the next opening. */
export function lazySurface<P extends object>(
  load: () => Promise<ComponentType<P>>,
  Failure: ComponentType<P> = Unavailable,
) {
  const make = () =>
    lazy(async (): Promise<{ default: ComponentType<P> }> => {
      try {
        return { default: await load() };
      } catch {
        // React caches the failure. Replace it even if this opening has already closed.
        next = make();
        return { default: Failure };
      }
    });
  let next = make();
  return function LazySurface(props: P) {
    // Keep the current attempt above Suspense so an ordinary render cannot start another.
    const [Surface] = useState(() => next);
    return (
      <Suspense fallback={null}>
        <Surface {...props} />
      </Suspense>
    );
  };
}

/** A failed dialog closes and reports the failure once through the host. */
export function lazyDialog<P extends { readonly onClose: () => void }>(
  load: () => Promise<ComponentType<P>>,
) {
  return lazySurface<P>(load, FailedDialog);
}
