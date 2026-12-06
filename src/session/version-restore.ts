// Restoring a version as the document's content. In store mode, a host that restores versions
// itself saves the version as a new state, and the session takes it in like any other save
// (DOCE-SESSION-7). A shared room uses the host restore service when available, which publishes
// the restored content through the room. Without a suitable host route, restoration is an edit.

import { markSystemChange } from '../engine/transaction-kind.js';
import type { EditorHost, HostError } from '../host/adapters.js';
import { hostResult, UNAVAILABLE } from '../host/host-result.js';
import { copyDocumentAttrs } from '../model/document-attrs.js';
import type { DocumentSession } from './document-session.js';
import { failure, samePin } from './open-document.js';
import type { OpenedVersion } from './versions.js';

const notLoaded = () => failure('unavailable', 'The document is not loaded.');

const editDenied = () => failure('denied', 'The reader may not restore versions.');

// Edits the session's document to a version's content and template, then saves it.
async function restoreByEditing(session: DocumentSession, opened: OpenedVersion) {
  const shown = session.document.get();
  if (!shown) return notLoaded();
  if (!shown.capabilities.edit) return editDenied();
  if (!samePin(shown.pin, opened.pin) && !(await session.setTemplate(opened.pin))) {
    return session.status.get().error ?? failure('unavailable');
  }
  if (!session.document.get()?.capabilities.edit) return editDenied();
  const { doc } = opened.state;
  let accepted = false;
  session.update((state) => {
    const tr = state.tr.replaceWith(0, state.doc.content.size, doc.content);
    copyDocumentAttrs(tr, doc);
    const applied = state.applyTransaction(markSystemChange(tr));
    accepted = applied.transactions.length > 0;
    return applied.state;
  });
  if (!accepted)
    return failure('unavailable', 'The document could not apply the restored content.');
  if (session.mode === 'room') {
    return (await session.flush()) ? null : (session.status.get().error ?? failure('unavailable'));
  }
  await session.save();
  return session.status.get().error;
}

/** Makes an opened version the document's content; null once done, or why it could not be. */
export async function restoreVersion(
  { host, session }: { host: EditorHost; session: DocumentSession },
  opened: OpenedVersion,
): Promise<HostError | null> {
  const store = host.versions;
  const takesInRestore = session.mode === 'room' || host.documents.subscribe !== undefined;
  // The reader's changes are kept first, so the restored state supersedes them rather than
  // merging with them.
  if (!(await session.flush())) return session.status.get().error ?? failure('unavailable');
  if (!session.document.get()?.capabilities.edit) return editDenied();
  if (!store?.restore || !takesInRestore) return restoreByEditing(session, opened);
  const restored = await hostResult(async () =>
    store.restore ? store.restore(session.documentId, opened.version.revision) : UNAVAILABLE,
  );
  return restored.ok ? null : restored.error;
}
