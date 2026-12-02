// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readZipParts } from '../../../../test/docx-parts.js';
import { readDocx } from '../../../import/docx/read-docx.js';
import type { DocumentFile, StoredNode } from '../document-format.js';
import { writeDocx } from '../docx.js';
import type { TemplateFile } from '../template-format.js';

const text = (value: string): StoredNode => ({ type: 'text', text: value });
const paragraph = (value: string, attrs?: Record<string, unknown>): StoredNode => ({
  type: 'paragraph',
  ...(attrs ? { attrs } : {}),
  content: [text(value)],
});
const heading = (value: string): StoredNode => ({
  type: 'heading',
  attrs: { level: 1 },
  content: [text(value)],
});

// The element with a style id, from the styles part.
function styleOf(part: string, id: string): string {
  return new RegExp(`<w:style [^>]*w:styleId="${id}">.*?</w:style>`).exec(part)?.[0] ?? '';
}

// A document written with a template and read back.
async function readBack(file: DocumentFile, template: TemplateFile): Promise<DocumentFile> {
  const read = await readDocx(writeDocx(file, { template }), { template });
  if (!read.ok) throw new Error(read.message);
  return read.file;
}

const parts = (file: DocumentFile, template?: TemplateFile) =>
  readZipParts(writeDocx(file, { template }));

const ANNEX: TemplateFile = {
  formatVersion: 1,
  id: 'annex-sample',
  header: { height: '20mm', spacingToContent: '5mm', content: [paragraph('Running head')] },
  page: { margins: { top: '10mm', bottom: '15mm', left: '20mm', right: '20mm' } },
  footnotes: { suffix: ')', entrySpacing: '1em', text: { size: '10pt' } },
  sections: [
    { name: 'body' },
    {
      name: 'annex',
      styles: { paragraph: { size: '14pt', color: '#0000aa' }, heading1: { color: '#aa0000' } },
      footnotes: { suffix: ']' },
      header: { content: [] },
    },
  ],
};

const annexDocument: DocumentFile = {
  formatVersion: 1,
  sections: [
    {
      name: 'body',
      content: [
        heading('Body'),
        {
          type: 'paragraph',
          content: [text('Noted'), { type: 'footnote', content: [text('A.')] }],
        },
      ],
    },
    {
      name: 'annex',
      content: [
        heading('Annex'),
        {
          type: 'paragraph',
          content: [text('Annex'), { type: 'footnote', content: [text('B.')] }],
        },
      ],
    },
  ],
};

describe('direction and language', () => {
  const file = (direction: 'ltr' | 'rtl' | null, language: string | null): DocumentFile => ({
    formatVersion: 1,
    ...(direction ? { direction } : {}),
    ...(language ? { language } : {}),
    sections: [{ name: null, content: [paragraph('مرحبا')] }],
  });

  it('DOCE-FORMAT-5.4 writes a right-to-left document’s paragraphs and sections right to left', () => {
    const written = parts(file('rtl', 'ar'));
    const styles = written.get('word/styles.xml') ?? '';
    expect(styles).toContain('<w:pPrDefault><w:pPr><w:bidi/></w:pPr></w:pPrDefault>');
    expect(styles).toContain('<w:lang w:val="ar" w:eastAsia="ar" w:bidi="ar"/>');
    expect(written.get('word/document.xml')).toMatch(/<w:pgMar [^>]*\/><w:bidi\/><\/w:sectPr>/);
  });

  it('DOCE-FORMAT-5.4 takes the template’s direction and language when the document has none', () => {
    const template: TemplateFile = {
      formatVersion: 1,
      id: 'rtl',
      direction: 'rtl',
      language: 'he',
    };
    const styles = parts(file(null, null), template).get('word/styles.xml') ?? '';
    expect(styles).toContain('<w:bidi/>');
    expect(styles).toContain('<w:lang w:val="he"');
  });

  it('DOCE-FORMAT-5.4 writes a left-to-right document in English when neither sets more', () => {
    const written = parts(file(null, null));
    expect(written.get('word/styles.xml')).toContain('<w:lang w:val="en"');
    expect(written.get('word/styles.xml')).not.toContain('<w:bidi/>');
    expect(written.get('word/document.xml')).not.toContain('<w:bidi/>');
  });

  it('DOCE-FORMAT-5.4 writes bold and italics for complex scripts too', () => {
    const template: TemplateFile = {
      formatVersion: 1,
      id: 'bold',
      styles: { paragraph: { weight: 700, italic: true } },
    };
    const normal = styleOf(
      parts(file('rtl', 'ar'), template).get('word/styles.xml') ?? '',
      'Normal',
    );
    expect(normal).toContain('<w:b/><w:bCs/><w:i/><w:iCs/>');
  });
});

describe('section styles', () => {
  const written = parts(annexDocument, ANNEX);
  const styles = written.get('word/styles.xml') ?? '';
  const document = written.get('word/document.xml') ?? '';

  it('DOCE-FORMAT-5.4 writes a template section’s changed styles under its own ids', () => {
    const normal = styleOf(styles, 'Section1Normal');
    expect(normal).toContain('<w:name w:val="Normal (annex)"/>');
    expect(normal).toContain('<w:basedOn w:val="Normal"/>');
    expect(normal).toContain('<w:color w:val="0000AA"/><w:sz w:val="28"/>');
    const heading1 = styleOf(styles, 'Section1Heading1');
    expect(heading1).toContain('<w:basedOn w:val="Heading1"/>');
    expect(heading1).toContain('<w:color w:val="AA0000"/>');
    expect(heading1).toContain('<w:outlineLvl w:val="0"/>');
  });

  it('DOCE-FORMAT-5.4 keeps a section’s captions in the document’s text color, as the editor draws them', () => {
    const caption = styleOf(styles, 'Section1TableCaption');
    expect(caption).toContain('<w:sz w:val="28"/>');
    expect(caption).not.toContain('0000AA');
  });

  it('DOCE-FORMAT-5.4 gives the section’s paragraphs its styles and the others the template’s', () => {
    const [body = '', annex = ''] = document.split('<w:sectPr>');
    expect(body).toContain('<w:pStyle w:val="Heading1"/>');
    expect(body).not.toContain('Section1');
    expect(annex).toContain('<w:pStyle w:val="Section1Heading1"/>');
    expect(annex).toContain('<w:pStyle w:val="Section1Normal"/>');
  });

  it('DOCE-FORMAT-5.4 writes no section styles for a section that changes none', () => {
    const plain = parts({ formatVersion: 1, sections: annexDocument.sections.slice(0, 1) }, ANNEX);
    expect(plain.get('word/styles.xml')).not.toContain('Section1');
  });

  it('DOCE-FORMAT-5.8 reads a section’s styled headings back as headings', async () => {
    const file = await readBack(annexDocument, ANNEX);
    const annex = file.sections[1]?.content ?? [];
    expect(annex[0]?.type).toBe('heading');
    expect(annex[0]?.attrs?.level ?? 1).toBe(1);
  });
});

describe('page regions and footnotes', () => {
  const written = parts(annexDocument, ANNEX);
  const document = written.get('word/document.xml') ?? '';
  const footnotes = written.get('word/footnotes.xml') ?? '';

  it('DOCE-FORMAT-5.6 puts a header at the top margin and the body after its height and space', () => {
    // 10mm is 567 twips, 20mm 1134 and 5mm 283.
    expect(document).toContain(
      'w:top="1984" w:right="1134" w:bottom="850" w:left="1134" w:header="567"',
    );
  });

  it('DOCE-FORMAT-5.6 stands a header’s blocks with no space around them and ends it in its space to the body', () => {
    const header =
      [...written.entries()].find(([path]) => path.startsWith('word/header'))?.[1] ?? '';
    expect(header).toContain(
      '<w:p><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr><w:r><w:t xml:space="preserve">Running head</w:t>',
    );
    expect(header).toMatch(
      /<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="283" w:lineRule="exact"\/>.*?<\/w:p><\/w:hdr>$/,
    );
  });

  it('DOCE-FORMAT-5.6 gives a section without a header its margin alone', () => {
    const annex = document.slice(document.indexOf('Annex'));
    expect(annex).toContain('w:top="567" w:right="1134" w:bottom="850" w:left="1134" w:header="0"');
  });

  it('DOCE-FORMAT-5.7 follows each note’s number with its section’s suffix', () => {
    const notes = footnotes.split('<w:footnote w:id="').slice(1);
    expect(notes[0]).toContain(
      '<w:footnoteRef/></w:r><w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:t xml:space="preserve">)</w:t>',
    );
    expect(notes[1]).toContain('<w:t xml:space="preserve">]</w:t>');
  });

  it('DOCE-FORMAT-5.7 spaces notes and the separator as the template does', () => {
    const styles = written.get('word/styles.xml') ?? '';
    // An entry spacing of 1em at 10pt text is 10pt; the default space below the separator 12pt.
    expect(styleOf(styles, 'FootnoteText')).toContain('w:after="200"');
    expect(footnotes).toContain(
      '<w:spacing w:before="0" w:after="240" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:separator/></w:r>',
    );
  });

  it('DOCE-FORMAT-5.7 writes no separator line when the template switches it off', () => {
    const template: TemplateFile = { ...ANNEX, footnotes: { separator: { enabled: false } } };
    const off = parts(annexDocument, template).get('word/footnotes.xml') ?? '';
    expect(off).not.toContain('<w:separator/>');
    expect(off).not.toContain('<w:continuationSeparator/>');
    expect(off).toContain('w:type="separator"');
  });

  it('DOCE-FORMAT-5.8 reads a note back without its number’s suffix', async () => {
    const file = await readBack(annexDocument, ANNEX);
    const note = file.sections[0]?.content[1]?.content?.[1];
    expect(note?.content?.map((node) => node.text?.trim())).toEqual(['A.']);
  });
});
