import type { Transaction } from 'prosemirror-state';
import type { Mapping } from 'prosemirror-transform';
import { type Decoration, DecorationSet } from 'prosemirror-view';
import { isTextStep } from '../utils/changed-ranges.js';
import { isFields, isString } from '../utils/value-guards.js';
import type { ProofingIssueAt, ProofingState } from './proofing.js';
import { proofingLanguage, proofingRangeMatches } from './proofing-text.js';

type IssueIdentity = Pick<
  ProofingIssueAt,
  'from' | 'to' | 'source' | 'kind' | 'rule' | 'text' | 'category'
>;

/** Identifies one provider's issue at one occurrence in the document. */
export function proofingIssueKey(issue: IssueIdentity): string {
  const { from, to, source, kind, rule, text, category } = issue;
  return `${String(from)}:${String(to)}:${JSON.stringify([source, kind, rule?.id, text, category])}`;
}

/** Moves a proofing issue's key through an edit, leaving other issue types as they are. */
export function mapProofingIssueKey(key: string, mapping: Mapping): string | null {
  const prefix = /^(\d+):(\d+):/.exec(key);
  if (!prefix) return key;
  const from = mapping.map(Number(prefix[1]), 1);
  const to = mapping.map(Number(prefix[2]), -1);
  if (from >= to) return null;
  return `${String(from)}:${String(to)}:${key.slice(prefix[0].length)}`;
}

const isIssue = (value: unknown): value is ProofingIssueAt =>
  isFields(value) && isString(value.text) && isString(value.kind);

/** The issue a proofing decoration's spec marks. */
function issueOf<S>(spec: S): ProofingIssueAt {
  const issue = isFields(spec) ? spec.issue : undefined;
  if (!isIssue(issue)) throw new Error('A proofing decoration marks an issue.');
  return issue;
}

/** Reads the issue at its decoration's current positions. */
export function issueFromDecoration({ from, to, spec }: Decoration): ProofingIssueAt {
  const issue = { ...issueOf(spec), from, to };
  return { ...issue, key: proofingIssueKey(issue) };
}

/** A single inline replacement can only invalidate surviving marks touching its new range. */
export function mapDecorations(
  { decorations, issueCount, language }: ProofingState,
  tr: Transaction,
) {
  if (decorations === DecorationSet.empty) return { decorations, issueCount };
  const mapped = decorations.map(tr.mapping, tr.doc, {
    onRemove: () => {
      issueCount -= 1;
    },
  });
  const [step] = tr.steps;
  const affected =
    step && tr.steps.length === 1 && isTextStep(step, tr.before)
      ? mapped.find(step.from, step.from + step.slice.size)
      : mapped.find();
  const changed = affected.filter(({ from, to, spec }) => {
    const marked: unknown = spec;
    const $from = tr.doc.resolve(from);
    const was = isFields(marked) ? marked.language : undefined;
    return (
      proofingLanguage($from.parent, language) !== was ||
      !proofingRangeMatches($from, to, issueOf(marked).text)
    );
  });
  return { issueCount: issueCount - changed.length, decorations: mapped.remove(changed) };
}
