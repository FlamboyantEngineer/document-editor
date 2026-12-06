// The linked code dialog: an address the host resolves to code, previewed as it resolves. It
// changes the linked code selected, or inserts it.

import { CodeBlock } from '@flamboyantengineer/ui-components/code-block';
import { TextField } from '@flamboyantengineer/ui-components/text-field';
import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { EditorView } from 'prosemirror-view';
import { useEffect, useMemo, useState } from 'react';
import { codeTokenizerOf } from '../../engine/code-highlighting.js';
import { setLinkedCode } from '../../engine/index.js';
import { hostResult } from '../../host/host-result.js';
import type { CodeSourceAdapter, ResolvedCode } from '../../host/index.js';
import { detectCodeLanguage } from '../../model/index.js';
import { isString } from '../../utils/value-guards.js';
import { applying, type DialogProps, EditorModal, selectedNode, titleOf } from './dialog-parts.js';

type CodeState =
  | { readonly status: 'idle' | 'loading' | 'missing' | 'failed' }
  | { readonly status: 'ready'; readonly code: ResolvedCode };

// The code an address names, resolved by the host a moment after the address stops changing.
function useResolvedCode(view: EditorView, url: string, source: CodeSourceAdapter): CodeState {
  const address = url.trim();
  const request = useMemo(() => ({ view, address, source }), [view, address, source]);
  const [answer, setAnswer] = useState<{ request: typeof request; state: CodeState } | null>(null);
  useEffect(() => {
    const { view, address, source } = request;
    const owner = view.dom.ownerDocument.defaultView;
    if (!owner || !address) return undefined;
    const controller = new owner.AbortController();
    const settle = (state: CodeState) => {
      if (!controller.signal.aborted) setAnswer({ request, state });
    };
    const timer = owner.setTimeout(() => {
      void hostResult(() => source.resolve(address, { signal: controller.signal })).then(
        (result) => {
          settle(
            result.ok
              ? { status: 'ready', code: result.value }
              : { status: result.error.kind === 'not-found' ? 'missing' : 'failed' },
          );
        },
      );
    }, 300);
    return () => {
      owner.clearTimeout(timer);
      controller.abort();
    };
  }, [request]);
  if (!address) return { status: 'idle' };
  return answer?.request === request ? answer.state : { status: 'loading' };
}

// The dialog's status and error lines for the code's state.
function codeMessages(code: CodeState, labels: DialogProps['labels']) {
  if (code.status === 'loading') return { status: labels.codeStatus('loading') };
  if (code.status === 'missing' || code.status === 'failed') {
    return { error: labels.codeStatus(code.status) };
  }
  return {};
}

// The language a linked code block names, if any.
function storedLanguageOf(node: ProseMirrorNode | null): string | undefined {
  const language: unknown = node?.attrs['language'];
  return isString(language) ? language : undefined;
}

// The linked code to insert, once the address resolved.
function linkedCode(url: string, code: ResolvedCode | null, language: string | undefined) {
  return setLinkedCode({
    url: url.trim(),
    code: code?.code ?? '',
    language: code?.language ?? detectCodeLanguage(url) ?? language,
    startLine: code?.startLine,
  });
}

// The code the address resolved to, highlighted and numbered from its first line in its file, in
// the only part of the dialog that scrolls; a placeholder until then.
function CodePreview({
  url,
  code,
  labels,
}: {
  url: string;
  code: CodeState;
  labels: DialogProps['labels'];
}) {
  const ready = code.status === 'ready' ? code.code : null;
  const language = ready ? (ready.language ?? detectCodeLanguage(url) ?? undefined) : undefined;
  return (
    <div className="de-linked-code-preview" data-state={code.status}>
      {ready ? (
        <CodeBlock
          code={ready.code}
          language={language}
          tokenize={codeTokenizerOf(language)}
          lineNumbers
          firstLineNumber={ready.startLine}
        />
      ) : (
        <p className="de-linked-code-preview__empty">{labels.codePreviewEmpty}</p>
      )}
    </div>
  );
}

/** Inserts linked code, or changes the linked code selected. */
export function LinkedCodeDialog({
  view,
  labels,
  onClose,
  codeSource,
}: DialogProps & { codeSource: CodeSourceAdapter }) {
  const [node] = useState(() => selectedNode(view.state, ['linked_code_block']));
  const [url, setUrl] = useState(isString(node?.attrs.url) ? node.attrs.url : '');
  const code = useResolvedCode(view, url, codeSource);
  const ready = code.status === 'ready' ? code.code : null;
  return (
    <EditorModal
      view={view}
      onClose={onClose}
      data-dialog="linked-code"
      size="lg"
      title={titleOf(node ? labels.editLinkedCode : labels.linkedCode)}
      {...codeMessages(code, labels)}
      primaryAction={applying(view, {
        label: node ? labels.applyAction : labels.insertAction,
        command: linkedCode(url, ready, storedLanguageOf(node)),
        isDisabled: !ready,
      })}
    >
      <TextField
        label={labels.codeAddress}
        description={labels.codeAddressHint}
        type="url"
        autoFocus
        tracksChanges={false}
        value={url}
        onChange={setUrl}
      />
      <CodePreview url={url} code={code} labels={labels} />
    </EditorModal>
  );
}
