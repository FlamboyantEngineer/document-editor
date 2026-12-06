// @vitest-environment node
import katex from 'katex';
import { describe, expect, it } from 'vitest';
import { buildDocx, paragraph, run } from '../../../test/fixtures/docx/build-docx-fixture.js';
import { MATH_STRUCTURES } from '../../model/format/docx/word-math.js';
import { readXml } from '../xml-read.js';
import { mathLatex } from './docx-math.js';
import { readDocx } from './read-docx.js';

const M = 'http://schemas.openxmlformats.org/officeDocument/2006/math';

// An equation's LaTeX, checked to typeset as the editor's math renderer reads LaTeX.
function latexOf(omml: string, root = 'm:oMath'): string | null {
  const latex = mathLatex(readXml(`<${root} xmlns:m="${M}">${omml}</${root}>`));
  if (latex !== null) {
    expect(() =>
      katex.renderToString(latex, { throwOnError: true, output: 'mathml', displayMode: true }),
    ).not.toThrow();
  }
  return latex;
}

const r = (text: string, properties = '') =>
  `<m:r>${properties ? `<m:rPr>${properties}</m:rPr>` : ''}<m:t>${text}</m:t></m:r>`;
const arg = (name: string, ...content: string[]) => `<m:${name}>${content.join('')}</m:${name}>`;
const e = (...content: string[]) => arg('e', ...content);
const pr = (name: string, values: Record<string, string>) =>
  `<m:${name}>${Object.entries(values)
    .map(([key, value]) => `<m:${key} m:val="${value}"/>`)
    .join('')}</m:${name}>`;

const math = (text: string) => `<m:oMath>${r(text)}</m:oMath>`;

describe('Word equations read as LaTeX', () => {
  it.each([
    ['fraction', `<m:f>${arg('num', r('a'))}${arg('den', r('b'))}</m:f>`, String.raw`\frac{a}{b}`],
    [
      'linear fraction',
      `<m:f>${pr('fPr', { type: 'lin' })}${arg('num', r('a+1'))}${arg('den', r('b'))}</m:f>`,
      '{a+1}/b',
    ],
    [
      'stacked without a bar',
      `<m:f>${pr('fPr', { type: 'noBar' })}${arg('num', r('n'))}${arg('den', r('k'))}</m:f>`,
      String.raw`\genfrac{}{}{0pt}{}{n}{k}`,
    ],
    ['superscript', `${r('E=m')}<m:sSup>${e(r('c'))}${arg('sup', r('2'))}</m:sSup>`, 'E=mc^2'],
    ['subscript', `<m:sSub>${e(r('x'))}${arg('sub', r('i+1'))}</m:sSub>`, 'x_{i+1}'],
    [
      'both scripts',
      `<m:sSubSup>${e(r('x'))}${arg('sub', r('i'))}${arg('sup', r('2'))}</m:sSubSup>`,
      'x_i^2',
    ],
    [
      'scripts before',
      `<m:sPre>${arg('sub', r('1'))}${arg('sup', r('2'))}${e(r('X'))}</m:sPre>`,
      '{}_1^2X',
    ],
    [
      'square root',
      `<m:rad>${pr('radPr', { degHide: '1' })}<m:deg/>${e(r('y'))}</m:rad>`,
      String.raw`\sqrt{y}`,
    ],
    ['cube root', `<m:rad>${arg('deg', r('3'))}${e(r('y'))}</m:rad>`, String.raw`\sqrt[3]{y}`],
    [
      'sum',
      `<m:nary>${pr('naryPr', { chr: '∑' })}${arg('sub', r('i=1'))}${arg('sup', r('n'))}${e(r('i'))}</m:nary>`,
      String.raw`\sum_{i=1}^n i`,
    ],
    [
      'integral by default',
      `<m:nary>${arg('sub', r('0'))}${arg('sup', r('∞'))}${e(r('f(x)dx'))}</m:nary>`,
      String.raw`\int_0^\infty f(x)dx`,
    ],
    [
      'brackets with a separator',
      `<m:d>${pr('dPr', { begChr: '[', endChr: ']', sepChr: ',' })}${e(r('a'))}${e(r('b'))}</m:d>`,
      String.raw`\left[ a , b \right]`,
    ],
    ['parentheses by default', `<m:d>${e(r('x'))}</m:d>`, String.raw`\left( x \right)`],
    [
      'set braces',
      `<m:d>${pr('dPr', { begChr: '{', endChr: '}' })}${e(r('x'))}</m:d>`,
      String.raw`\left\{ x \right\}`,
    ],
    ['hat by default', `<m:acc>${e(r('x'))}</m:acc>`, String.raw`\hat{x}`],
    ['vector', `<m:acc>${pr('accPr', { chr: '⃗' })}${e(r('v'))}</m:acc>`, String.raw`\vec{v}`],
    [
      'overline',
      `<m:bar>${pr('barPr', { pos: 'top' })}${e(r('z'))}</m:bar>`,
      String.raw`\overline{z}`,
    ],
    ['underline by default', `<m:bar>${e(r('z'))}</m:bar>`, String.raw`\underline{z}`],
    [
      'limit',
      `<m:limLow>${e(r('lim', '<m:sty m:val="p"/>'))}${arg('lim', r('x→0'))}</m:limLow>`,
      String.raw`\lim_{x\to0}`,
    ],
    [
      'over',
      `<m:limUpp>${e(r('=', ''))}${arg('lim', r('def', '<m:sty m:val="p"/>'))}</m:limUpp>`,
      String.raw`\overset{\mathrm{def}}{=}`,
    ],
    ['brace below', `<m:groupChr>${e(r('a+b'))}</m:groupChr>`, String.raw`\underbrace{a+b}`],
    [
      'matrix',
      `<m:m><m:mr>${e(r('a'))}${e(r('b'))}</m:mr><m:mr>${e(r('c'))}${e(r('d'))}</m:mr></m:m>`,
      String.raw`\begin{matrix} a & b \\ c & d \end{matrix}`,
    ],
    [
      'function',
      `<m:func><m:fName>${r('sin', '<m:sty m:val="p"/>')}</m:fName>${e(r('θ'))}</m:func>`,
      String.raw`\sin\theta`,
    ],
    ['boxed', `<m:borderBox>${e(r('x'))}</m:borderBox>`, String.raw`\boxed{x}`],
    [
      'Greek and operators',
      r('α≤β±γ×δ≠ε'),
      String.raw`\alpha\leq\beta\pm\gamma\times\delta\neq\epsilon`,
    ],
    ['letters after a command', r('πr'), String.raw`\pi r`],
    ['mathematical italic letters', r('𝑥+𝑦'), 'x+y'],
    ['characters LaTeX reads as its own', r('50% &amp; #1_a'), String.raw`50\%\&\#1\_a`],
    ['plain text', r('if x &gt; 0', '<m:nor/>'), String.raw`\text{if x > 0}`],
    [
      'plain text with characters LaTeX reads',
      r('5% &amp; $_', '<m:nor/>'),
      String.raw`\text{5\% \& \$\_}`,
    ],
    ['double-struck letters', r('R', '<m:scr m:val="double-struck"/>'), String.raw`\mathbb{R}`],
    ['script letters', r('L', '<m:scr m:val="script"/>'), String.raw`\mathcal{L}`],
    [
      'equation array aligned at its ampersands',
      `<m:eqArr>${e(r('x&amp;=1'))}${e(r('y&amp;=2'))}</m:eqArr>`,
      String.raw`\begin{aligned} x&=1 \\ y&=2 \end{aligned}`,
    ],
    ['bold', r('v', '<m:sty m:val="b"/>'), String.raw`\mathbf{v}`],
  ])('DOCE-IMPORT-2.2 reads a %s', (_name, omml, latex) => {
    expect(latexOf(omml)).toBe(latex);
  });

  it('DOCE-IMPORT-2.2 reads a display paragraph of several equations one per line', () => {
    expect(latexOf(math('a=b'), 'm:oMathPara')).toBe('a=b');
    expect(latexOf(math('a=b') + math('c=d'), 'm:oMathPara')).toBe(
      String.raw`\begin{gathered} a=b \\ c=d \end{gathered}`,
    );
  });

  it('DOCE-IMPORT-2.2 gives null for what the shared table does not know', () => {
    expect(latexOf(`<m:nary>${pr('naryPr', { chr: '⨁' })}${e(r('x'))}</m:nary>`)).toBeNull();
    expect(latexOf(`<m:acc>${pr('accPr', { chr: '⃛' })}${e(r('x'))}</m:acc>`)).toBeNull();
    expect(latexOf(`<m:d>${pr('dPr', { begChr: '⟦' })}${e(r('x'))}</m:d>`)).toBeNull();
    expect(latexOf(`<m:newStructure>${e(r('x'))}</m:newStructure>`)).toBeNull();
    expect(latexOf(`<m:f>${arg('num', '<m:unknown/>')}${arg('den', r('b'))}</m:f>`)).toBeNull();
  });

  it('DOCE-IMPORT-2.2 reads every structure the shared table lists', () => {
    for (const name of Object.keys(MATH_STRUCTURES)) {
      const local = name.slice(2);
      const omml =
        name === 'm:r'
          ? r('x')
          : `<${name}>${e(r('x'))}${arg('num', r('1'))}${arg('den', r('2'))}${arg('fName', r('sin'))}</${name}>`;
      expect(latexOf(omml), local).not.toBeNull();
    }
  });

  it('DOCE-IMPORT-2.2 keeps an equation it cannot read as plain text, with a warning', async () => {
    const body = [
      paragraph(
        `${run('Inline ')}<m:oMath>${r('x')}<m:sSup>${e(r('y'))}${arg('sup', r('2'))}</m:sSup></m:oMath>`,
      ),
      paragraph(
        `<m:oMathPara><m:oMath><m:f>${arg('num', r('a'))}${arg('den', r('b'))}</m:f></m:oMath></m:oMathPara>`,
      ),
      paragraph(`<m:oMath><m:nary>${pr('naryPr', { chr: '⨁' })}${e(r('x'))}</m:nary></m:oMath>`),
    ].join('');
    const result = await readDocx(buildDocx({ body }));
    if (!result.ok) throw new Error(result.error.message);
    expect(result.value.file.sections[0]?.content).toEqual([
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Inline ' },
          { type: 'math', attrs: { source: 'xy^2' } },
        ],
      },
      { type: 'mathBlock', attrs: { source: String.raw`\frac{a}{b}` } },
      { type: 'paragraph', content: [{ type: 'text', text: 'x' }] },
    ]);
    expect(result.value.warnings.map(({ code, count }) => ({ code, count }))).toEqual([
      { code: 'equation-as-text', count: 1 },
    ]);
  });
});
