/** A kind of body-only content a page header or footer leaves out. */
export type BodyOnlyKind = 'pageBreak' | 'contents' | 'figures' | 'tables' | 'footnote';

/** How each body-only kind is named in a template problem. */
export const BODY_ONLY_NAMES: Readonly<Record<BodyOnlyKind, string>> = {
  pageBreak: 'a page break',
  contents: 'a list of contents',
  figures: 'a list of figures',
  tables: 'a list of tables',
  footnote: 'a footnote marker',
};
