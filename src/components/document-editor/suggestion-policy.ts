// The editor's one policy for deciding suggestions, which the comments margin and the context menu
// share: a reader who edits may decide, as the host's capabilities allow, and a writer who suggests may still withdraw their own.

import type { SuggestionPolicy } from '../../engine/index.js';
import type { EditorHost } from '../../host/index.js';
import type { DocumentEditorProps } from './document-editor.js';
import { canDecideSuggestions } from './save-status-item.js';

/**
 * Who the reader's suggestions are by: the editor's `author`, else the reader the comments know,
 * the same person the policy decides as (DOCE-SUGGESTIONS-1.10).
 */
export function suggestionAuthor(
  props: Pick<DocumentEditorProps, 'author'> & {
    readonly host?: Pick<Partial<EditorHost>, 'identity'> | undefined;
  },
): string | null {
  return props.author ?? props.host?.identity?.currentPerson().id ?? null;
}

/** The policy for deciding suggestions in an editor with these props. */
export function editorSuggestionPolicy(
  props: Pick<DocumentEditorProps, 'isEditable' | 'isSuggesting' | 'author' | 'capabilities'> & {
    readonly host?: Pick<Partial<EditorHost>, 'identity'> | undefined;
    readonly comments?: Pick<NonNullable<DocumentEditorProps['comments']>, 'decide'> | undefined;
  },
): SuggestionPolicy {
  const { isEditable = true, isSuggesting = false, comments } = props;
  return {
    me: suggestionAuthor(props),
    canDecide: canDecideSuggestions({ isEditable, isSuggesting, capabilities: props.capabilities }),
    canWithdraw: isEditable,
    decide: comments?.decide,
  };
}
