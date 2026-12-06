// A toolbar popover that runs a command once the writer chooses in it: the command runs after the
// popover has closed, so focus returns to the document rather than to the button that opened it.
// Its button reads whether the command can run from the editor's store, drawn only when that
// changes (DOCE-EDITOR-1.7).

import type { Command } from 'prosemirror-state';
import { useCallback, useEffect, useRef, useState } from 'react';
import { type EditorContext, unavailableReason } from './editor-context.js';
import { useEditorPart, useEditorReader } from './editor-store.js';

/** The open state of a toolbar popover, and `choose`, which closes it and then runs a command. */
export function usePopoverCommand() {
  const [isOpen, setOpen] = useState(false);
  const pending = useRef<Command | null>(null);
  // The command runs on the state shown last.
  const read = useEditorReader();
  useEffect(() => {
    const command = pending.current;
    if (isOpen || !command) return;
    pending.current = null;
    read()?.run(command);
  }, [isOpen, read]);
  const choose = (command: Command) => {
    pending.current = command;
    setOpen(false);
  };
  return { isOpen, setOpen, choose, read };
}

/** What a popover's button shows for a state: whether its command can run, and why not. */
interface CommandShown {
  readonly enabled: boolean;
  /** Why the writer cannot edit there, while the command cannot run. */
  readonly reason: string | undefined;
  readonly editable: boolean;
  readonly labels: EditorContext['labels'];
}

const sameShown = (a: CommandShown, b: CommandShown) =>
  a.enabled === b.enabled &&
  a.reason === b.reason &&
  a.editable === b.editable &&
  a.labels === b.labels;

/** Whether `command`, which keeps its identity, can run at the selection, as a state shows it. */
export function useCommandShown(command: Command): CommandShown | null {
  const select = useCallback(
    (context: EditorContext): CommandShown => {
      const enabled = context.canRun(command);
      return {
        enabled,
        reason: enabled ? undefined : unavailableReason(context),
        editable: context.isEditable,
        labels: context.labels,
      };
    },
    [command],
  );
  return useEditorPart(select, sameShown);
}
