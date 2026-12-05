// How template composition recognizes a supplied title and removes a duplicate imported title page.
import { requireDefined } from '../../utils/value-guards.js';
import type { StoredNode, StoredSection } from '../format/document-format.js';
import { hasTemplateVariable } from './template-content.js';

// Whether stored content shows the document's title: a title heading, or a variable or `{{key}}`
// token of one of the title variables.
export function showsTitle(
  sections: readonly StoredSection[],
  variables: readonly string[],
): boolean {
  const keys = new Set(variables);
  const shows = (node: StoredNode): boolean => {
    if (node.type === 'heading' && node.attrs?.title === true) return true;
    if (node.type === 'variable') return keys.has(String(node.attrs?.key));
    if (node.type === 'text') return keys.size > 0 && hasTemplateVariable(node.text ?? '', keys);
    // A code example only evaluates variables in its caption. Its source stays literal.
    if (node.type === 'codeBlock')
      return (node.content ?? []).some((child) => child.type === 'caption' && shows(child));
    return (node.content ?? []).some(shows);
  };
  return sections.some((section) => section.content.some(shows));
}

const isEmptyBlock = (node: StoredNode) =>
  node.type === 'pageBreak' ||
  (node.type === 'paragraph' &&
    (node.content ?? []).every((child) => child.type === 'text' && !child.text?.trim()));

// Content without its title heading; when the title leads it, past empty paragraphs and page
// breaks, those go too up to the first other block, so no empty title page is left.
export function withoutTitle(content: readonly StoredNode[]): StoredNode[] {
  const at = content.findIndex((node) => node.type === 'heading' && node.attrs?.title === true);
  if (at < 0) return [...content];
  const leads = content.slice(0, at).every(isEmptyBlock);
  if (!leads) return content.filter((_, index) => index !== at);
  let end = at + 1;
  while (end < content.length && isEmptyBlock(requireDefined(content[end], 'content[end]')))
    end += 1;
  return content.slice(end);
}
