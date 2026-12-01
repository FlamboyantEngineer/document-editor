// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  addNumberedList,
  addNumberingScope,
  createWordNumbering,
  numberingProperties,
  restartParagraphs,
  writeNumberingPart,
} from './numbering.js';
import {
  bulletLevels,
  headingLevels,
  numberLevels,
  paragraphLevels,
  writeLevel,
} from './numbering-levels.js';

describe('Word numbering levels', () => {
  it('DOCE-FORMAT-5.5 numbers each heading level with the levels above it', () => {
    const levels = headingLevels({
      heading1: { numbering: { format: 'I.' } },
      heading2: { numbering: { format: 'I.1', prefix: 'Part ' } },
      heading3: { numbering: { format: 'I.1.a)' } },
    });
    expect(levels.slice(0, 4)).toEqual([
      { format: 'upperRoman', text: '%1.' },
      { format: 'decimal', text: 'Part %1.%2' },
      { format: 'lowerLetter', text: '%1.%2.%3)' },
      { format: 'none', text: '' },
    ]);
  });

  it('DOCE-FORMAT-5.5 numbers paragraph levels with their indentation', () => {
    const levels = paragraphLevels({
      paragraph: {
        numbering: {
          format: '1.',
          levels: [null, { format: 'a)', numberIndent: '0pt', textIndent: '12pt' }],
        },
      },
    });
    expect(levels[0]).toMatchObject({ format: 'decimal', text: '%1.' });
    expect(levels[1]).toEqual({
      format: 'lowerLetter',
      text: '%2)',
      indent: { left: 240, hanging: 240 },
    });
    expect(
      paragraphLevels({ paragraph: { numbering: { enabled: false, format: '1.' } } })[0],
    ).toMatchObject({
      format: 'none',
    });
  });

  it('DOCE-FORMAT-5.5 numbers no paragraph level while the paragraph format is off', () => {
    // The base template's shape: levels with formats of their own under a format switched off.
    const styles = {
      paragraph: { numbering: { enabled: false, format: '1.', levels: [{ format: 'a)' }] } },
    };
    const none = { format: 'none', text: '' };
    expect(paragraphLevels(styles)).toEqual(Array.from({ length: 6 }, () => none));
    expect(paragraphLevels(styles, { depth: 1, text: '1.', separated: true })[0]).toEqual(none);
    expect(paragraphLevels({ paragraph: { numbering: { format: '' } } })[0]).toEqual(none);
    const numbering = createWordNumbering();
    addNumberingScope(numbering, styles);
    const paragraphs = writeNumberingPart(numbering).split('<w:name w:val="Paragraphs"/>')[1];
    expect(paragraphs).toMatch(
      /^<w:lvl w:ilvl="0"><w:start w:val="1"\/><w:numFmt w:val="none"\/><w:suff w:val="nothing"\/><w:lvlText w:val=""\/>/,
    );
  });

  it("DOCE-FORMAT-5.5 writes a level's elements in the order of the schema", () => {
    expect(writeLevel({ format: 'decimal', text: '%1.' }, 0)).toBe(
      '<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:suff w:val="space"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/></w:lvl>',
    );
    expect(
      writeLevel({ format: 'bullet', text: '•', indent: { left: 360, hanging: 360 } }, 1),
    ).toBe(
      '<w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="360" w:hanging="360"/></w:pPr></w:lvl>',
    );
  });

  it('DOCE-FORMAT-5.5 numbers the paragraphs under a heading after its number', () => {
    const styles = { paragraph: { numbering: { format: '1.1.1.' } } };
    const levels = paragraphLevels(styles, { depth: 2, text: '1.2.', separated: true });
    expect(levels[0]).toMatchObject({ format: 'decimal', text: '1.2.%1.' });
    expect(levels[1]).toMatchObject({ text: '1.2.%1.%2.' });
    expect(paragraphLevels(styles, { depth: 1, text: 'A-3', separated: false })[0]?.text).toBe(
      'A-3.%1.',
    );
    const numbering = createWordNumbering();
    const scope = addNumberingScope(numbering, styles);
    restartParagraphs(numbering, scope, {
      styles,
      context: { depth: 2, text: '1.2.', separated: true },
    });
    expect(writeNumberingPart(numbering)).toContain(
      '<w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:suff w:val="space"/><w:lvlText w:val="1.2.%1."/>',
    );
  });

  it('DOCE-FORMAT-5.5 writes list bullets and numbers from the list settings', () => {
    expect(bulletLevels({ bullet: 'square', indentation: '24pt' })[1]).toEqual({
      format: 'bullet',
      text: '▪',
      indent: { left: 960, hanging: 360 },
    });
    expect(bulletLevels({ bullet: '–' })[0]?.text).toBe('–');
    expect(numberLevels({ format: 'a)', prefix: '(' })[2]).toMatchObject({
      format: 'lowerLetter',
      text: '(%3)',
    });
  });
});

describe('Word numbering part', () => {
  it('DOCE-FORMAT-5.5 names each definition and gives runs that count on their own a number', () => {
    const numbering = createWordNumbering();
    const scope = addNumberingScope(numbering, { heading1: { numbering: { format: '1.' } } });
    const first = scope.paragraphs;
    restartParagraphs(numbering, scope);
    expect(scope.paragraphs).not.toBe(first);
    const list = addNumberedList(numbering, scope, { start: 4, level: 0 });
    const part = writeNumberingPart(numbering);
    for (const kind of ['Headings', 'Paragraphs', 'Bullets', 'Numbers']) {
      expect(part).toContain(`<w:name w:val="${kind}"/>`);
    }
    expect(part).toContain(
      `<w:num w:numId="${String(list)}"><w:abstractNumId w:val="3"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="4"/>`,
    );
    expect(part.indexOf('<w:num ')).toBeGreaterThan(part.lastIndexOf('</w:abstractNum>'));
    expect(numberingProperties(list, 2)).toBe(
      `<w:numPr><w:ilvl w:val="2"/><w:numId w:val="${String(list)}"/></w:numPr>`,
    );
  });
});
