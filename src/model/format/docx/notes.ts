// The footnotes part and the document settings that number footnotes: through the document, or
// from 1 on each page, as the template numbers them, each note's number followed by its section's
// suffix, under a separator or none, as the template sets it.

import type { ResolvedFootnoteSettings } from '../../templates/template-scopes.js';
import type { FootnoteSettings, Length, TextSettings } from '../template-format.js';
import { run } from './inline.js';
import { escapeXml, toTwips, WORD_NAMESPACES, XML_DECLARATION } from './word-xml.js';

/** The size of footnote text when the template sets none. */
export const FOOTNOTE_TEXT_SIZE = '9pt';

/** A written footnote: its runs, and the text its number is followed by in the note. */
export interface WrittenFootnote {
  readonly runs: string;
  readonly suffix: string;
}

/**
 * A length of the footnote area as an absolute length: one in `em` is of the area's text size, as
 * the editor reads it; null when it is neither.
 */
export function footnoteAreaLength(
  length: Length | null | undefined,
  text: TextSettings,
): string | null {
  const em = /^(\d+(?:\.\d+)?)em$/.exec(String(length ?? '').trim());
  if (!em) return toTwips(length) === null ? null : (length ?? null);
  const size = toTwips(text.size ?? FOOTNOTE_TEXT_SIZE);
  return size === null ? null : `${String((Number(em[1]) * size) / 20)}pt`;
}

// Word's separator footnote: Word's own line, or none when the template switches it off, and the
// template's space below it. Word draws its line in its own length and weight, which every word
// processor reads; the template's thickness and color are not carried.
function separatorParagraph(
  settings: ResolvedFootnoteSettings,
  kind: 'separator' | 'continuationSeparator',
): string {
  const after = toTwips(footnoteAreaLength(settings.spacingToContent, settings.text)) ?? 0;
  const spacing = `<w:spacing w:before="0" w:after="${String(after)}" w:line="240" w:lineRule="auto"/>`;
  const line = settings.separator.enabled ? `<w:r><w:${kind}/></w:r>` : '';
  return `<w:p><w:pPr>${spacing}</w:pPr>${line}</w:p>`;
}

/** The footnotes part: the separators, then each footnote's runs after its number and suffix. */
export function writeFootnotesPart(
  footnotes: readonly WrittenFootnote[],
  settings: ResolvedFootnoteSettings,
): string {
  const separator = (id: string, type: 'separator' | 'continuationSeparator') =>
    `<w:footnote w:type="${type}" w:id="${id}">${separatorParagraph(settings, type)}</w:footnote>`;
  const reference = '<w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr>';
  return [
    XML_DECLARATION,
    `<w:footnotes ${WORD_NAMESPACES}>`,
    separator('-1', 'separator'),
    separator('0', 'continuationSeparator'),
    ...footnotes.map(
      ({ runs, suffix }, index) =>
        `<w:footnote w:id="${String(index + 1)}"><w:p><w:pPr><w:pStyle w:val="FootnoteText"/></w:pPr><w:r>${reference}<w:footnoteRef/></w:r>${suffix ? run(suffix, '<w:rStyle w:val="FootnoteReference"/>') : ''}<w:r><w:t xml:space="preserve"> </w:t></w:r>${runs}</w:p></w:footnote>`,
    ),
    '</w:footnotes>',
  ].join('');
}

/**
 * The settings part: how footnotes are numbered, and the template section each section is, in
 * order, so that a reader places them again (an empty name for a section outside them).
 */
export function writeSettingsPart(
  footnotes: FootnoteSettings | null | undefined,
  sections: readonly string[],
): string {
  const restart = footnotes?.numbering === 'page' ? '<w:numRestart w:val="eachPage"/>' : '';
  return [
    XML_DECLARATION,
    `<w:settings ${WORD_NAMESPACES}>`,
    '<w:defaultTabStop w:val="720"/>',
    `<w:footnotePr>${restart}<w:footnote w:id="-1"/><w:footnote w:id="0"/></w:footnotePr>`,
    '<w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat>',
    `<w:docVars><w:docVar w:name="sections" w:val="${escapeXml(JSON.stringify(sections))}"/></w:docVars>`,
    '</w:settings>',
  ].join('');
}
