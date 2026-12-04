// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readZipParts } from '../../../../test/docx-parts.js';
import { wordSchemaErrors } from '../../../../test/word-schema.js';
import type { DocumentFile, StoredNode } from '../document-format.js';
import { writeDocx } from '../docx.js';
import { officeMath } from './equations.js';
import { MATH_STRUCTURES } from './word-math.js';

// An equation's XML with its text runs shown as `[text]` and its properties as `name=value`.
const shown = (latex: string) =>
  officeMath(latex)
    .replaceAll(
      /<m:r>(?:<m:rPr>(.*?)<\/m:rPr>)?<m:t xml:space="preserve">([^<]*)<\/m:t><\/m:r>/g,
      '$1[$2]',
    )
    .replaceAll(/<m:(\w+) m:val="([^"]*)"\/>/g, '$1=$2 ')
    .replaceAll(/<\/?m:oMath>/g, '');

const SOURCES = [
  String.raw`x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}`,
  String.raw`\sum_{i=1}^{n} i^2 + \int_0^\infty e^{-x}\,dx`,
  String.raw`\lim_{x \to 0} \frac{\sin x}{x} = 1`,
  String.raw`\left( \frac{a}{b} \right) \left\{ x \mid x > 0 \right\}`,
  String.raw`\begin{pmatrix} 1 & 2 \\ 3 & 4 \end{pmatrix} \begin{cases} x & x \ge 0 \\ -x \end{cases}`,
  String.raw`\begin{aligned} a &= b \\ c &= d \end{aligned}`,
  String.raw`\hat{x} \overline{z} \underbrace{a+b}_{n} \overset{!}{=} \boxed{y} \phantom{w}`,
  String.raw`\mathbb{R} \mathbf{v} \text{if } \alpha \operatorname{argmax}_x f \binom{n}{k} \not\in`,
  String.raw`\unknown{x}{y} + \frac{1}{`,
  String.raw`a \\ b`,
];

const fileOf = (...content: StoredNode[]): DocumentFile => ({
  formatVersion: 1,
  sections: [{ name: null, content }],
});
const mathBlock = (source: string): StoredNode => ({ type: 'mathBlock', attrs: { source } });
const inline = (source: string): StoredNode => ({
  type: 'paragraph',
  content: [
    { type: 'text', text: 'So ' },
    { type: 'math', attrs: { source } },
  ],
});

describe('equations', () => {
  it('DOCE-FORMAT-5.14 builds fractions, roots and scripts', () => {
    expect(shown(String.raw`\frac{a}{b_1} + \sqrt[3]{x^2}`)).toBe(
      '<m:f><m:num>[a]</m:num><m:den><m:sSub><m:e>[b]</m:e><m:sub>[1]</m:sub></m:sSub></m:den></m:f>[+]' +
        '<m:rad><m:deg>[3]</m:deg><m:e><m:sSup><m:e>[x]</m:e><m:sup>[2]</m:sup></m:sSup></m:e></m:rad>',
    );
    expect(shown(String.raw`\sqrt{x}`)).toBe(
      '<m:rad><m:radPr>degHide=1 </m:radPr><m:deg></m:deg><m:e>[x]</m:e></m:rad>',
    );
  });

  it('DOCE-FORMAT-5.14 puts an n-ary operator over the term after it, its limits under and over it', () => {
    expect(shown(String.raw`\sum_{i=1}^n a_i = 1`)).toBe(
      '<m:nary><m:naryPr>chr=∑ limLoc=undOvr </m:naryPr><m:sub>[i=1]</m:sub><m:sup>[n]</m:sup>' +
        '<m:e><m:sSub><m:e>[a]</m:e><m:sub>[i]</m:sub></m:sSub></m:e></m:nary>[=1]',
    );
    expect(shown(String.raw`\int f`)).toBe(
      '<m:nary><m:naryPr>chr=∫ limLoc=subSup subHide=1 supHide=1 </m:naryPr><m:sub></m:sub><m:sup></m:sup><m:e>[f]</m:e></m:nary>',
    );
  });

  it('DOCE-FORMAT-5.14 writes delimiters, matrices, cases and equation arrays', () => {
    expect(shown(String.raw`\left[ a \middle| b \right.`)).toBe(
      '<m:d><m:dPr>begChr=[ endChr= </m:dPr><m:e>[a]</m:e><m:e>[b]</m:e></m:d>',
    );
    expect(shown(String.raw`\begin{bmatrix} 1 & 2 \\ 3 \end{bmatrix}`)).toBe(
      '<m:d><m:dPr>begChr=[ endChr=] </m:dPr><m:e><m:m><m:mPr><m:mcs><m:mc><m:mcPr>count=2 mcJc=center </m:mcPr></m:mc></m:mcs></m:mPr>' +
        '<m:mr><m:e>[1]</m:e><m:e>[2]</m:e></m:mr><m:mr><m:e>[3]</m:e><m:e></m:e></m:mr></m:m></m:e></m:d>',
    );
    expect(shown(String.raw`\begin{aligned} a &= b \\ c &= d \\ \end{aligned}`)).toBe(
      '<m:eqArr><m:e>[a&amp;=b]</m:e><m:e>[c&amp;=d]</m:e></m:eqArr>',
    );
  });

  it('DOCE-FORMAT-5.14 writes functions upright, a limit under its name, and text and alphabets in their styles', () => {
    expect(shown(String.raw`\lim_{x \to 0} x`)).toBe(
      '<m:func><m:fName><m:limLow><m:e>sty=p [lim]</m:e><m:lim>[x→0]</m:lim></m:limLow></m:fName><m:e>[x]</m:e></m:func>',
    );
    expect(shown(String.raw`\sin(2x)`)).toBe(
      '<m:func><m:fName>sty=p [sin]</m:fName><m:e>[(2x)]</m:e></m:func>',
    );
    expect(shown(String.raw`\mathbb{R} \mathbf{v} \text{if } \alpha`)).toBe(
      'scr=double-struck [R]sty=b [v]<m:nor/>[if ][α]',
    );
  });

  it('DOCE-FORMAT-5.14 writes accents, bars, limits, braces and boxes', () => {
    expect(shown(String.raw`\hat{x}\overline{y}\underset{a}{b}\overbrace{c}^{d}\boxed{e}`)).toBe(
      '<m:acc><m:accPr>chr=\u0302 </m:accPr><m:e>[x]</m:e></m:acc>' +
        '<m:bar><m:barPr>pos=top </m:barPr><m:e>[y]</m:e></m:bar>' +
        '<m:limLow><m:e>[b]</m:e><m:lim>[a]</m:lim></m:limLow>' +
        '<m:limUpp><m:e><m:groupChr><m:groupChrPr>chr=⏞ pos=top vertJc=bot </m:groupChrPr><m:e>[c]</m:e></m:groupChr></m:e><m:lim>[d]</m:lim></m:limUpp>' +
        '<m:borderBox><m:e>[e]</m:e></m:borderBox>',
    );
  });

  it('DOCE-FORMAT-5.14 writes a command it does not know, and LaTeX that does not read, as its source', () => {
    expect(shown(String.raw`\unknown{x}{y} + 1`)).toBe(String.raw`<m:nor/>[\unknown{x}{y}][+1]`);
    expect(shown(String.raw`\frac{1}{`)).toBe('<m:f><m:num>[1]</m:num><m:den></m:den></m:f>');
    const deep = `${'{'.repeat(20_000)}x${'}'.repeat(20_000)}`;
    expect(shown(deep)).toBe(`<m:nor/>[${deep}]`);
    expect(officeMath('')).toBe('<m:oMath></m:oMath>');
  });

  it('DOCE-FORMAT-5.14 writes inline math among the text and display math centred, its number at the right margin', () => {
    const document =
      readZipParts(writeDocx(fileOf(inline('a'), mathBlock('b')))).get('word/document.xml') ?? '';
    expect(document).toContain(
      '<w:t xml:space="preserve">So </w:t></w:r><m:oMath><m:r><m:t xml:space="preserve">a</m:t></m:r></m:oMath></w:p>',
    );
    expect(document).toContain(
      '<w:pPr><w:tabs><w:tab w:val="center" w:pos="4513"/><w:tab w:val="right" w:pos="9026"/></w:tabs></w:pPr><w:r><w:tab/></w:r><m:oMath><m:r><m:t xml:space="preserve">b</m:t></m:r></m:oMath><w:r><w:tab/></w:r><w:r><w:t xml:space="preserve">(Eq. 1.)</w:t></w:r>',
    );
    const header = { content: [mathBlock('c')] };
    const parts = readZipParts(
      writeDocx(fileOf(mathBlock('d')), { template: { formatVersion: 1, id: 'h', header } }),
    );
    const region = [...parts].find(([path]) => /^word\/header\d+\.xml$/.test(path))?.[1] ?? '';
    expect(region).toContain(
      '<m:oMathPara><m:oMathParaPr><m:jc m:val="center"/></m:oMathParaPr><m:oMath><m:r><m:t xml:space="preserve">c</m:t>',
    );
  });

  it('DOCE-FORMAT-5.14 writes only structures the Word reader reads back', () => {
    const ARGUMENTS = new Set(['oMath', 'e', 'num', 'den', 'sub', 'sup', 'deg', 'lim', 'fName']);
    const written = new Set(
      SOURCES.flatMap((source) =>
        [...officeMath(source).matchAll(/<m:(\w+)>/g)].map(([, name]) => name ?? ''),
      ).filter(
        (name) => !name.endsWith('Pr') && !/^(mr|mcs|mc)$/.test(name) && !ARGUMENTS.has(name),
      ),
    );
    expect([...written].filter((name) => !Object.hasOwn(MATH_STRUCTURES, `m:${name}`))).toEqual([]);
    expect(written.size).toBeGreaterThan(15);
  });

  it('DOCE-FORMAT-5.14 writes equations valid against the schema', async () => {
    const written = writeDocx(fileOf(...SOURCES.map(mathBlock), ...SOURCES.map(inline)));
    expect(await wordSchemaErrors(new Map([['equations', readZipParts(written)]]))).toEqual([]);
  });
});
