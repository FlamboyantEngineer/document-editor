// What a session follows beside its document, in either mode: the reader's capabilities as the
// host changes them, the page's lifecycle, and newer saves of the template the document pins.

import { type ConnectionGate, gateCapabilities } from '../collab/connection.js';
import type { EditorHost, SavedState } from '../host/adapters.js';
import { type EditorCapabilities, resolveEditingMode } from '../host/capabilities.js';
import type { TemplatePin } from '../model/format/template-format.js';
import type { SessionDocument } from './document-session.js';
import { samePin } from './open-document.js';
import type { WritableStore } from './value-store.js';

/** What a session follows, and what it does when each changes. */
interface SessionFollowers {
  host: EditorHost;
  documentId: string;
  document: WritableStore<SessionDocument | null>;
  /** Called when the page is hidden or left: the session keeps its changes. */
  onLeave: () => void;
  /** In room mode, what the connection's phase lets the reader do (DOCE-SESSION-3.4). */
  gate?: (() => ConnectionGate | null) | undefined;
}

/**
 * The document with the capabilities the host grants the reader, as the room connection's gate
 * narrows them in room mode, and the editing mode they give (DOCE-SESSION-1.4, DOCE-SESSION-3.4).
 */
export function withCapabilities(
  document: SessionDocument,
  granted: EditorCapabilities,
  gate?: ConnectionGate | null,
): SessionDocument {
  const capabilities = gate ? gateCapabilities(granted, gate) : granted;
  return { ...document, capabilities, editingMode: resolveEditingMode(capabilities) };
}

/** Whether `latest` is a newer saved state of the template than the one the document pins. */
function newerTemplate(pinned: SavedState | null, latest: SavedState | null): SavedState | null {
  if (!latest) return null;
  if (!pinned) return latest;
  return latest.sequence > pinned.sequence ? latest : null;
}

// Follows the pinned template's saves, telling the document of a revision newer than its pin.
function followTemplate(
  { host, document }: SessionFollowers,
  pin: TemplatePin,
  pinned: SavedState | null,
) {
  let active = true;
  const stop = host.templates?.subscribe?.(pin.id, (latest) => {
    const current = document.get();
    if (!active || !current || !samePin(current.pin, pin)) return;
    if (current.templateUpdate && latest.sequence <= current.templateUpdate.sequence) return;
    document.set({ ...current, templateUpdate: newerTemplate(pinned, latest) });
  });
  return () => {
    active = false;
    stop?.();
  };
}

// What stops a follower that follows nothing.
const stopNothing = (): void => undefined;

/**
 * Follows the host for an open document until `stop`; `followTemplate` follows the saves of the
 * template the document pins, again whenever the pin changes.
 */
export function followSession(followers: SessionFollowers) {
  const { host, documentId, document, onLeave, gate } = followers;
  let latest: EditorCapabilities | null = null;
  let active = true;
  const stops: (() => void)[] = [
    host.permissions.subscribe?.(documentId, (capabilities) => {
      if (!active) return;
      latest = capabilities;
      const current = document.get();
      if (current) document.set(withCapabilities(current, capabilities, gate?.()));
    }) ?? (() => undefined),
    host.lifecycle?.subscribe((event) => {
      if (active && (event === 'hidden' || event === 'leaving')) onLeave();
    }) ?? (() => undefined),
  ];
  let stopTemplate = stopNothing;
  return {
    granted: (loaded: EditorCapabilities) => latest ?? loaded,
    followTemplate: (pin: TemplatePin | null, pinned: SavedState | null) => {
      stopTemplate();
      stopTemplate = active && pin ? followTemplate(followers, pin, pinned) : () => undefined;
    },
    stop: () => {
      if (!active) return;
      active = false;
      stopTemplate();
      for (const stop of stops) stop();
    },
  };
}
