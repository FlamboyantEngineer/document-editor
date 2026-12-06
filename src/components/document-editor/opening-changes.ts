import type { EditorView } from 'prosemirror-view';
import type { DocumentEditorProps } from './document-editor.js';
import { useDocumentValues } from './document-values.js';
import { useOpeningAbbreviations } from './opening-abbreviations.js';
import { useStaleScripts } from './script-entries.js';

// What opening a document changes, for a writer who edits directly: the scripts that run on
// opening, the texts of variables it stores none for, and, when the host asks, the abbreviations
// brought up to date with the glossary; and the variables' texts, whenever the host's change.
export function useOpeningChanges(view: EditorView | null, props: DocumentEditorProps) {
  const { state, isEditable = true, isSuggesting = false } = props;
  const writes = isEditable && !isSuggesting;
  useStaleScripts(view, { plugins: state.plugins, runner: props.host?.scripts, enabled: writes });
  useOpeningAbbreviations(view, {
    plugins: state.plugins,
    doc: state.doc,
    glossary: props.host?.glossary,
    enabled: writes && props.refreshAbbreviationsOnOpen === true,
  });
  useDocumentValues(view, {
    plugins: state.plugins,
    values: state.doc.attrs.values,
    variables: props.host?.variables,
    template: props.template,
    enabled: writes,
  });
}
