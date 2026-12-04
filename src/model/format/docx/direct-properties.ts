// Properties written blocks take from what holds them, as Word writes them, on their paragraphs and
// runs: a table cell's alignment and text color, since a Word cell has neither, and a page region's
// blocks standing with no space between them. A paragraph or run that sets its own keeps it, so a
// cell inside the cell keeps its own, and a link keeps its link color, as in the editor.

// The paragraph properties written after the alignment, in the order Word reads them; the writer
// writes only these among them.
const AFTER_JUSTIFICATION =
  /<w:(?:textDirection|textAlignment|outlineLvl|rPr|sectPr)[ />]|<\/w:pPr>/;

// The paragraph properties written after the spacing, in the order Word reads them.
const AFTER_SPACING =
  /<w:(?:ind|contextualSpacing|mirrorIndents|suppressOverlap|jc|textDirection|textAlignment|outlineLvl|rPr|sectPr)[ />]|<\/w:pPr>/;

// The run properties written after the color, in the order Word reads them.
const AFTER_COLOR =
  /<w:(?:spacing|w|kern|position|sz|szCs|highlight|u|effect|bdr|shd|fitText|vertAlign|rtl|cs|em|lang)[ />]|<\/w:rPr>/;

// Properties with an element put in its place, unless they hold one of its kind.
function insertBefore(properties: string, element: string, after: RegExp): string {
  const name = /^<w:\w+/.exec(element)?.[0] ?? '';
  if (properties.includes(`${name} `) || properties.includes(`${name}/`)) return properties;
  const at = after.exec(properties)?.index ?? properties.length;
  return properties.slice(0, at) + element + properties.slice(at);
}

// Written blocks with each paragraph that sets no such property given one, in its place.
function setParagraphs(xml: string, element: string, after: RegExp): string {
  return xml.replaceAll(/<w:p>(<w:pPr>.*?<\/w:pPr>)?/g, (_paragraph, properties?: string) =>
    properties
      ? `<w:p>${insertBefore(properties, element, after)}`
      : `<w:p><w:pPr>${element}</w:pPr>`,
  );
}

/** Written blocks with each paragraph that sets no alignment of its own aligned as `jc` says. */
export function alignParagraphs(xml: string, justification: string): string {
  return setParagraphs(xml, `<w:jc w:val="${justification}"/>`, AFTER_JUSTIFICATION);
}

/** Written blocks with each paragraph that sets no spacing of its own taking no space around it. */
export function unspacedParagraphs(xml: string): string {
  return setParagraphs(xml, '<w:spacing w:before="0" w:after="0"/>', AFTER_SPACING);
}

// The run properties written after strikethrough, in the order Word reads them.
const AFTER_STRIKE =
  /<w:(?:dstrike|outline|shadow|emboss|imprint|noProof|snapToGrid|vanish|webHidden|color|spacing|w|kern|position|sz|szCs|highlight|u|effect|bdr|shd|fitText|vertAlign|rtl|cs|em|lang)[ />]|<\/w:rPr>/;

/** Written runs with each run that is not struck through struck through, as a ticked item's. */
export function strikeRuns(xml: string): string {
  const element = '<w:strike/>';
  return xml.replaceAll(/<w:r>(<w:rPr>.*?<\/w:rPr>)?/g, (_run, properties?: string) =>
    properties
      ? `<w:r>${insertBefore(properties, element, AFTER_STRIKE)}`
      : `<w:r><w:rPr>${element}</w:rPr>`,
  );
}

/** Written blocks with each run that sets no color of its own, and is no link, in a color. */
export function colorRuns(xml: string, color: string): string {
  const element = `<w:color w:val="${color}"/>`;
  return xml.replaceAll(/<w:r>(<w:rPr>.*?<\/w:rPr>)?/g, (run, properties?: string) => {
    if (!properties) return `<w:r><w:rPr>${element}</w:rPr>`;
    if (properties.includes('<w:rStyle w:val="Hyperlink"/>')) return run;
    return `<w:r>${insertBefore(properties, element, AFTER_COLOR)}`;
  });
}

// Written blocks with `change` applied to each part outside a table and `table` to each table
// among them, whole; the tables inside a table are the table's.
function byTables(
  xml: string,
  change: (part: string) => string,
  table: (part: string) => string,
): string {
  let depth = 0;
  let from = 0;
  let result = '';
  for (const tag of xml.matchAll(/<w:tbl>|<\/w:tbl>/g)) {
    if (tag[0] === '<w:tbl>') {
      if (depth === 0) {
        result += change(xml.slice(from, tag.index));
        from = tag.index;
      }
      depth += 1;
      continue;
    }
    depth -= 1;
    if (depth === 0) {
      const end = tag.index + tag[0].length;
      result += table(xml.slice(from, end));
      from = end;
    }
  }
  return result + change(xml.slice(from));
}

// The paragraph properties written after the indent, in the order Word reads them.
const AFTER_INDENT =
  /<w:(?:contextualSpacing|mirrorIndents|suppressOverlap|jc|textDirection|textAlignment|outlineLvl|rPr|sectPr)[ />]|<\/w:pPr>/;

// An element's attribute `name` given `amount` more, or set to it.
function added(element: string, name: string, amount: number): string {
  const own = new RegExp(` w:${name}="(-?\\d+)"`).exec(element);
  if (!own) return element.replace(/\/>$/, ` w:${name}="${String(amount)}"/>`);
  return element.replace(own[0], ` w:${name}="${String(Number(own[1]) + amount)}"`);
}

// Paragraph properties standing in by `amount` more on each side.
function indented(properties: string, amount: number): string {
  const own = /<w:ind[ /][^>]*>/.exec(properties)?.[0];
  if (!own) {
    const element = `<w:ind w:left="${String(amount)}" w:right="${String(amount)}"/>`;
    return insertBefore(properties, element, AFTER_INDENT);
  }
  return properties.replace(own, added(added(own, 'left', amount), 'right', amount));
}

// The table properties written after the indent, in the order Word reads them.
const AFTER_TABLE_INDENT = /<w:(?:tblBorders|shd|tblLayout|tblCellMar|tblLook)[ />]|<\/w:tblPr>/;

// A table standing in by `amount` more from its leading edge.
function indentedTable(table: string, amount: number): string {
  const properties = /<w:tblPr>.*?<\/w:tblPr>/.exec(table)?.[0];
  if (!properties) return table;
  const own = /<w:tblInd [^>]*\/>/.exec(properties)?.[0];
  const next = own
    ? properties.replace(own, added(own, 'w', amount))
    : insertBefore(
        properties,
        `<w:tblInd w:w="${String(amount)}" w:type="dxa"/>`,
        AFTER_TABLE_INDENT,
      );
  return table.replace(properties, next);
}

/**
 * Written blocks standing in by `amount` twips more, as a quote stands its blocks in: each
 * paragraph on both sides, each table from its leading edge, its cells' paragraphs as they are.
 */
export function indentBlocks(xml: string, amount: number): string {
  if (!amount) return xml;
  return byTables(
    xml,
    (part) =>
      part.replaceAll(
        /<w:p>(<w:pPr>.*?<\/w:pPr>)?/g,
        (_paragraph, properties?: string) =>
          `<w:p>${indented(properties ?? '<w:pPr></w:pPr>', amount)}`,
      ),
    (table) => indentedTable(table, amount),
  );
}
