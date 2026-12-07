import type { Key } from '@flamboyantengineer/ui-components/core';
import { Dialog } from '@flamboyantengineer/ui-components/dialog';
import { TextField } from '@flamboyantengineer/ui-components/text-field';
import { isComposingKey } from '@flamboyantengineer/ui-components/utils';
import { useState } from 'react';
import { revisionHooks as hooks } from './revision-hooks.js';
import {
  REVISION_NAME_MAX_LENGTH,
  type RevisionItem,
  type RevisionTimeFormat,
  revisionTitle,
} from './revision-item.js';
import type { RevisionLabels } from './revision-labels.js';

interface RevisionDialogProps {
  version: RevisionItem;
  labels: RevisionLabels;
  timeFormat: RevisionTimeFormat;
  action: 'rename' | 'restore';
  onClose: () => void;
  onRename?: ((key: Key, label: string) => void | Promise<void>) | undefined;
  onRestore?: ((key: Key) => void | Promise<void>) | undefined;
}

/** Dialog owns pending, error feedback and returning focus after the revision operation settles. */
export function RevisionDialog({
  version,
  labels,
  timeFormat,
  action,
  onClose,
  onRename,
  onRestore,
}: RevisionDialogProps) {
  const [name, setName] = useState(version.label ?? '');
  const restoring = action === 'restore';
  return (
    <Dialog
      {...hooks.slot('dialog', { action })}
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      role={restoring ? 'alertdialog' : 'dialog'}
      title={
        restoring
          ? labels.restoreRevisionTitle(revisionTitle(version, timeFormat))
          : version.label
            ? labels.renameRevision
            : labels.nameRevision
      }
      description={restoring ? labels.restoreRevisionDescription : undefined}
      cancelAction={{ autoFocus: restoring }}
      primaryAction={{
        label: restoring ? labels.confirmRestoreRevision : labels.saveRevision,
        onPress: async (close) => {
          if (restoring) await onRestore?.(version.id);
          else if (name.trim() !== (version.label ?? '')) await onRename?.(version.id, name.trim());
          close();
        },
      }}
    >
      {restoring
        ? null
        : ({ runPrimaryAction }) => (
            <TextField
              label={labels.revisionName}
              value={name}
              onChange={setName}
              maxLength={REVISION_NAME_MAX_LENGTH}
              autoFocus
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !isComposingKey(event.nativeEvent)) {
                  event.preventDefault();
                  runPrimaryAction();
                }
              }}
            />
          )}
    </Dialog>
  );
}
