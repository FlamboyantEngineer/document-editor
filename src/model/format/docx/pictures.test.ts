// @vitest-environment node
import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { readZipParts } from '../../../../test/docx-parts.js';
import { readDocx } from '../../../import/docx/read-docx.js';
import type { Fields } from '../../../utils/value-guards.js';
import type { DocumentFile, StoredNode } from '../document-format.js';
import { type DocxOptions, writeDocx } from '../docx.js';
import type { LeftOutNode } from '../left-out.js';

// A 2 by 1 pixel PNG, as its bytes and as a data address.
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGP4z8DAwPAfAAcAAf9+CLHQAAAAAElFTkSuQmCC';
const PNG = Uint8Array.from(atob(PNG_BASE64), (char) => char.charCodeAt(0));
const DATA = `data:image/png;base64,${PNG_BASE64}`;

const paragraph = (...content: StoredNode[]): StoredNode => ({ type: 'paragraph', content });
const figure = (attrs: Fields): StoredNode => ({
  type: 'figure',
  attrs: { alt: 'Pond', width: 200, height: 100, ...attrs },
  content: [{ type: 'caption', content: [{ type: 'text', text: 'A pond' }] }],
});
const image = (attrs: Fields): StoredNode => ({
  type: 'image',
  attrs: { alt: 'Leaf', width: 16, height: 8, ...attrs },
});

const fileOf = (...content: StoredNode[]): DocumentFile => ({
  formatVersion: 1,
  sections: [{ name: null, content }],
});

const files = (file: DocumentFile, options: DocxOptions = {}) =>
  unzipSync(writeDocx(file, options));
const parts = (file: DocumentFile, options: DocxOptions = {}) =>
  readZipParts(writeDocx(file, options));

// The extent of each drawing in a part, in pixels.
const extents = (xml: string) =>
  [...xml.matchAll(/<wp:extent cx="(\d+)" cy="(\d+)"\/>/g)].map(([, cx, cy]) => [
    Number(cx) / 9525,
    Number(cy) / 9525,
  ]);

describe('pictures', () => {
  it('DOCE-FORMAT-5.12 embeds a picture a data address holds, once for every place it is drawn', () => {
    const file = fileOf(figure({ src: DATA }), paragraph(image({ src: DATA })));
    const zipped = files(file);
    expect(zipped['word/media/image1.png']).toEqual(PNG);
    expect(Object.keys(zipped).filter((path) => path.startsWith('word/media/'))).toHaveLength(1);
    const written = parts(file);
    expect(written.get('[Content_Types].xml')).toContain(
      '<Default Extension="png" ContentType="image/png"/>',
    );
    expect(written.get('word/_rels/document.xml.rels')).toContain(
      '<Relationship Id="rIdImage1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>',
    );
    const document = written.get('word/document.xml') ?? '';
    expect(document.match(/<a:blip r:embed="rIdImage1"\/>/g)).toHaveLength(2);
    expect(document).toContain('<wp:docPr id="1" name="Picture 1" descr="Pond"/>');
    expect(document).toContain('<wp:docPr id="2" name="Picture 2" descr="Leaf"/>');
    expect(extents(document)).toEqual([
      [200, 100],
      [16, 8],
    ]);
    expect(document).not.toContain(PNG_BASE64);
  });

  it('DOCE-FORMAT-5.12 embeds the file the host hands in for another address', () => {
    const asked: string[] = [];
    const images = (address: string) => {
      asked.push(address);
      return { bytes: PNG };
    };
    const zipped = files(fileOf(figure({ src: 'https://example.com/pond.png' })), { images });
    expect(asked).toEqual(['https://example.com/pond.png']);
    expect(zipped['word/media/image1.png']).toEqual(PNG);
  });

  it('DOCE-FORMAT-5.12 narrows a picture wider than the text whole, and fills the text width when set to', () => {
    // The base page's text width is 9026 twips, 601.7 pixels.
    const wide = fileOf(figure({ src: DATA, width: 1200, height: 600 }));
    const [[width = 0, height = 0] = []] = extents(parts(wide).get('word/document.xml') ?? '');
    expect(width).toBeCloseTo(9026 / 15, 0);
    expect(height).toBeCloseTo(9026 / 30, 0);
    const filled = fileOf(figure({ src: DATA, layout: 'fit-page-width' }));
    const [[across = 0] = []] = extents(parts(filled).get('word/document.xml') ?? '');
    expect(across).toBeCloseTo(9026 / 15, 0);
  });

  it('DOCE-FORMAT-5.12 aligns a figure and its caption where its layout puts it', () => {
    const document = parts(fileOf(figure({ src: DATA, layout: 'right' }))).get('word/document.xml');
    const [picture = '', caption = ''] = document?.match(/<w:p>.*?<\/w:p>/g) ?? [];
    expect(picture).toContain('<w:pPr><w:jc w:val="right"/></w:pPr>');
    expect(caption).toContain('<w:jc w:val="right"/>');
    const plain = parts(fileOf(figure({ src: DATA }))).get('word/document.xml') ?? '';
    expect(plain).not.toContain('<w:jc ');
  });

  it('DOCE-FORMAT-5.12 writes a picture it has no drawable file for as its alternative text, and reports it', () => {
    const left: LeftOutNode[] = [];
    const svg =
      'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/%3E';
    const document =
      parts(
        fileOf(
          figure({ src: 'https://example.com/missing.png' }),
          paragraph(image({ src: svg, alt: '' })),
        ),
        { onLeftOut: (node) => left.push(node) },
      ).get('word/document.xml') ?? '';
    expect(document).toContain('<w:t xml:space="preserve">[Picture: Pond]</w:t>');
    expect(document).toContain('<w:t xml:space="preserve">[Picture]</w:t>');
    expect(document).not.toContain('missing.png');
    expect(left).toEqual([
      { type: 'figure', reason: 'image-unavailable' },
      { type: 'image', reason: 'image-unavailable' },
    ]);
  });

  it('DOCE-FORMAT-5.12 asks the host to draw an SVG a data address holds', () => {
    const asked: string[] = [];
    const svg = 'data:image/svg+xml,%3Csvg%2F%3E';
    const zipped = files(fileOf(figure({ src: svg })), {
      images: (address) => (asked.push(address), { bytes: PNG }),
    });
    expect(asked).toEqual([svg]);
    expect(zipped['word/media/image1.png']).toEqual(PNG);
  });

  it('DOCE-FORMAT-5.12 draws a signature’s strokes above its name, from the picture the host draws of them', () => {
    const vector = {
      viewBox: { width: 100, height: 20 },
      paths: [{ d: 'M0 0L100 20', fill: false, strokeWidth: 2 }],
    };
    const signed: StoredNode = {
      type: 'signature',
      attrs: { person: 'u1', label: 'Alex Doe', vector },
    };
    const asked: string[] = [];
    const document =
      parts(fileOf(paragraph(signed)), {
        images: (address) => (asked.push(address), { bytes: PNG }),
      }).get('word/document.xml') ?? '';
    expect(decodeURIComponent(asked[0] ?? '')).toMatch(
      /^data:image\/svg\+xml,<svg [^>]*viewBox="0 0 100 20"[^>]*><path d="M0 0L100 20"/,
    );
    // The 2 by 1 picture fitted whole into the editor's 120 by 48 box.
    expect(extents(document)).toEqual([[96, 48]]);
    expect(document).toMatch(
      /<\/w:drawing><\/w:r><w:r><w:br\/><\/w:r><w:r><w:rPr><w:u w:val="single"\/><\/w:rPr><w:t xml:space="preserve">Alex Doe<\/w:t>/,
    );
    const left: LeftOutNode[] = [];
    const plain =
      parts(fileOf(paragraph(signed)), { onLeftOut: (node) => left.push(node) }).get(
        'word/document.xml',
      ) ?? '';
    expect(plain).not.toContain('<w:drawing>');
    expect(plain).toContain('Alex Doe');
    expect(left).toEqual([{ type: 'signature', reason: 'image-unavailable' }]);
  });

  it('DOCE-FORMAT-5.12 relates a header’s and a footnote’s pictures from their own parts', () => {
    const note: StoredNode = { type: 'footnote', content: [image({ src: DATA })] };
    const header = { content: [paragraph(image({ src: DATA }))] };
    const written = parts(fileOf(paragraph({ type: 'text', text: 'Body' }, note)), {
      template: { formatVersion: 1, id: 'logo', header },
    });
    const headerRels = [...written.entries()].find(([path]) =>
      /^word\/_rels\/header\d+\.xml\.rels$/.test(path),
    )?.[1];
    expect(headerRels).toContain('Id="rIdImage1"');
    expect(written.get('word/_rels/footnotes.xml.rels')).toContain('Id="rIdImage1"');
    expect(written.get('word/_rels/document.xml.rels')).not.toContain('rIdImage');
  });

  it('DOCE-FORMAT-5.8 reads an embedded figure back as a figure at its size', async () => {
    const read = await readDocx(writeDocx(fileOf(figure({ src: DATA }))));
    if (!read.ok) throw new Error(read.error.message);
    const [read0] = read.value.file.sections[0]?.content ?? [];
    expect(read0?.type).toBe('figure');
    expect(read0?.attrs).toMatchObject({ alt: 'Pond', width: 200, height: 100 });
  });
});
