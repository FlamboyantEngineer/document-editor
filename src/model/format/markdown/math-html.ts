// The editor's inline math span, used in Markdown when dollar delimiters cannot carry the source.

const escaped = new Map(
  ['&', '"', "'", '<', '>', '|', '\t', '\r', '\n'].map((character) => [
    `&#${String(character.charCodeAt(0))};`,
    character,
  ]),
);
const mathSpan = /<span data-inline-type="latex" data-inline-content="([^"<>]*)">\1<\/span>/y;

/** Whether dollar delimiters would change or fail to read this source. */
export function needsMathHtml(source: string): boolean {
  if (/^[ \t]|[ \t]$|[\r\n]/.test(source)) return true;
  let end = source.length;
  while (source[end - 1] === '\\') end -= 1;
  return (source.length - end) % 2 === 1;
}

/** The schema's inline math span, with table delimiters and line feeds kept inside entities. */
export function writeMathHtml(source: string): string {
  const encoded = source.replaceAll(
    /[&"'<>|\t\r\n]/g,
    (character) => `&#${String(character.charCodeAt(0))};`,
  );
  return `<span data-inline-type="latex" data-inline-content="${encoded}">${encoded}</span>`;
}

/** Reads one span written by the Markdown writer, without interpreting general HTML. */
export function readMathHtml(source: string, from: number, limit: number) {
  mathSpan.lastIndex = from;
  const match = mathSpan.exec(source);
  if (!match?.[1] || mathSpan.lastIndex > limit) return null;
  return {
    end: mathSpan.lastIndex,
    source: match[1].replaceAll(/&#\d{1,3};/g, (entity) => escaped.get(entity) ?? entity),
  };
}
