import { Fragment, type Node as ProseMirrorNode } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import { movedDocument } from '../engine/template-move.js';
import { hostResult } from '../host/host-result.js';
import type { TemplateFile, TemplatePin } from '../model/format/template-format.js';
import type { DocumentSession } from './document-session.js';
import { failure, samePin } from './open-document.js';
import type { RoomBinding } from './room-binding.js';
import { readConnection } from './room-follow.js';
import type { RoomRun } from './room-session.js';
import { changeTemplate } from './template-change.js';

// A conflict settles a choice between two independent template switches. Leave behind
// the unchosen template's fixed sections without dropping editable, reader-authored blocks.
function withoutRetiredSections(doc: ProseMirrorNode, previous: TemplateFile, next: TemplateFile) {
  const retained = new Set(next.sections?.map((section) => section.name));
  const removed = previous.sections?.filter(
    (section) => section.required && section.editable === false && !retained.has(section.name),
  );
  if (!removed?.length) return doc;
  const kept = doc.children.filter(
    (node) => !removed.some((section) => section.name === node.attrs.sectionName),
  );
  return doc.type.createAndFill(doc.attrs, Fragment.fromArray(kept)) ?? doc;
}

// A mounted view takes the body's system transaction synchronously during the pin change.
// Collect it here so the session publishes one document with both the pin and the new state.
function applyPin(
  run: RoomRun,
  binding: RoomBinding,
  {
    pin,
    template,
    settling,
  }: { pin: TemplatePin | null; template: TemplateFile; settling: boolean },
) {
  const { current, stores } = run;
  const shown = stores.document.get();
  if (!shown) return undefined;
  let taken: EditorState | undefined;
  current.takePin = (state) => {
    taken = state;
  };
  try {
    return stores.withTemplate(template, () => {
      binding.setPin(pin, (held) => {
        const body = settling ? withoutRetiredSections(held, shown.template, template) : held;
        return movedDocument(body, template) ?? body;
      });
      binding.flush(shown.state);
      return taken ?? binding.held(shown.state);
    });
  } finally {
    current.takePin = undefined;
  }
}

/** A failed draft write locks ordinary input, but still permits settling a template choice. */
export function roomSetTemplate(run: RoomRun, settling = false): DocumentSession['setTemplate'] {
  const { stores, options, signal } = run;
  return async (requestedPin) => {
    const room = run.current.room;
    const binding = room?.binding;
    const allowed = () => {
      if (!room || room.pausing.get() || room.reloading.get() || room.unreadable.get())
        return false;
      if (!settling) return stores.document.get()?.editingMode === 'edit';
      return (
        run.follow.granted(room.capabilities).edit &&
        readConnection(room.connection.getState(), room).gate.editable
      );
    };
    if (!binding || !allowed()) {
      const error = binding
        ? failure('denied', 'The reader may not change the template.')
        : failure('unavailable', 'The room is not open.');
      return { ok: false, error };
    }
    const pin = requestedPin ? { ...requestedPin } : null;
    const isCurrent = () => run.current.room?.binding === binding;
    const commit = {
      allowed,
      apply: (template: TemplateFile) => applyPin(run, binding, { pin, template, settling }),
    };
    const changed = await hostResult(() =>
      changeTemplate({ host: options.host, signal, isCurrent, commit }, stores, pin),
    );
    if (!changed.ok) return changed;
    if (isCurrent() && samePin(stores.document.get()?.pin ?? null, pin))
      run.follow.followTemplate(pin, changed.value.saved);
    return { ok: true, value: null };
  };
}
