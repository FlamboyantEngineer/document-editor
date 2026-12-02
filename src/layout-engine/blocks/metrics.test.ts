import { describe, expect, it } from 'vitest';
import type { TemplateFile } from '../../model/format/template-format.js';
import { mergeTemplateFiles } from '../../model/format/template-format-resolve.js';
import { BASE_TEMPLATE } from '../../model/templates/base-template.js';
import { lengthToCssPx } from '../../model/templates/template-css-values.js';
import { templateProperties } from '../../model/templates/template-properties.js';
import { blockMetrics } from './metrics.js';

// The base template with its paragraph at 16px and some of its lengths in em, as the stylesheet
// draws them: in the font size of the element that takes them.
function inEm(): TemplateFile {
  const styles = BASE_TEMPLATE.styles ?? {};
  return {
    ...BASE_TEMPLATE,
    styles: {
      ...styles,
      paragraph: { ...styles.paragraph, size: '16px', spaceAfter: '0.5em' },
      list: { ...styles.list, indentation: '2em', spaceBefore: '0.25em', spaceAfter: '1em' },
      table: { ...styles.table, cellPadding: '0.5em', border: { width: '0.125em' } },
    },
    footnotes: {
      ...BASE_TEMPLATE.footnotes,
      text: { ...BASE_TEMPLATE.footnotes?.text, size: '10px' },
      spacingToContent: '1em',
      entrySpacing: '0.5em',
      separator: { enabled: true, thickness: '0.2em', color: '#000000' },
    },
  } as TemplateFile;
}

describe('block metrics', () => {
  it('DOCE-PAGINATION-10.9 reads em lengths in the font size the stylesheet draws them in', () => {
    const metrics = blockMetrics(inEm());
    expect(metrics.em).toBe(16);
    expect(metrics.paragraphAfter).toBe(8);
    expect(metrics.list).toEqual({ indent: 32, before: 4, after: 16 });
    expect(metrics.table).toMatchObject({ cellPadding: 8, border: 2 });
    // The footnote area's lengths in its own text size.
    expect(metrics.footnotes).toEqual({ separator: 2, spacing: 10, entrySpacing: 5 });
  });

  it('DOCE-PAGINATION-10.9 reads rem lengths at the root size and falls back for forms the format does not take', () => {
    const styles = BASE_TEMPLATE.styles ?? {};
    const metrics = blockMetrics({
      ...BASE_TEMPLATE,
      styles: {
        ...styles,
        paragraph: { ...styles.paragraph, spaceAfter: '0.5rem' },
        list: { ...styles.list, indentation: '50%', spaceBefore: '-1em' },
      },
    } as TemplateFile);
    expect(metrics.paragraphAfter).toBe(8);
    // A percentage or a negative length is not a template length: the stylesheet is not given it.
    expect(metrics.list.indent).toBe(32);
    expect(metrics.list.before).toBe(0);
  });

  it('DOCE-PAGINATION-10.9 keeps absolute lengths and the defaults', () => {
    const metrics = blockMetrics(BASE_TEMPLATE);
    expect(metrics.em).toBe(12);
    expect(metrics.paragraphAfter).toBe(8);
    expect(metrics.list.indent).toBe(32);
  });

  it("DOCE-TEMPLATES-2.6 plans each scope's header and footer as its page draws them", () => {
    // The document's regions, and sections over them: lengths in a font size, which page geometry
    // does not read, a region of their own that sets no lengths, one that inherits, and zeros.
    const parent: TemplateFile = {
      formatVersion: 1,
      id: 'parent',
      header: { height: '24pt', spacingToContent: '8pt' },
      footer: { height: '12pt', spacingToContent: '6pt' },
    };
    const template = mergeTemplateFiles(parent, {
      formatVersion: 1,
      id: 'child',
      footer: { spacingToContent: '2em' },
      sections: [
        { name: 'em', header: { spacingToContent: '0.5em', height: '2em' } },
        { name: 'rem', footer: { spacingToContent: '1rem', height: '3rem' } },
        { name: 'own', header: { content: [] }, footer: { content: [] } },
        { name: 'inherits', header: { inherit: true }, footer: { inherit: true } },
        { name: 'zero', header: { height: '0pt', spacingToContent: '0pt' } },
        // A footnote area's lengths may be in em, of its text's size, on both sides.
        {
          name: 'notes',
          footnotes: {
            spacingToContent: '1.5em',
            entrySpacing: '0.5em',
            separator: { thickness: '0.25em' },
            text: { size: '8pt' },
          },
        },
      ],
    });
    const document = templateProperties(template);
    // A section's page is drawn in the document's scope: what the section sets not, it inherits.
    const drawn = (scope: string | null, name: string) => {
      const section = template.sections?.find((each) => each.name === scope) ?? null;
      const value = templateProperties(template, { section })[name] ?? document[name];
      return Number.parseFloat(value ?? '0px');
    };
    // A footnote area's length as drawn: an em one in the area's text size.
    const inArea = (scope: string | null, name: string) => {
      const section = template.sections?.find((each) => each.name === scope) ?? null;
      const own = templateProperties(template, { section });
      const size =
        own['--doc-footnote-text-font-size'] ?? document['--doc-footnote-text-font-size'];
      const text = Number.parseFloat(lengthToCssPx(size) ?? '0px');
      const value = own[name] ?? document[name] ?? '0px';
      if (value.endsWith('em')) return Number.parseFloat(value) * text;
      return Number.parseFloat(lengthToCssPx(value) ?? '0px');
    };
    for (const scope of [null, 'em', 'rem', 'own', 'inherits', 'zero', 'notes']) {
      const metrics = blockMetrics(template, scope);
      const notes = `${scope ?? 'document'} footnotes`;
      expect(inArea(scope, '--doc-footnote-spacing-to-content'), notes).toBeCloseTo(
        metrics.footnotes.spacing,
      );
      expect(inArea(scope, '--doc-footnote-entry-spacing'), notes).toBeCloseTo(
        metrics.footnotes.entrySpacing,
      );
      expect(inArea(scope, '--doc-footnote-separator-thickness'), notes).toBeCloseTo(
        metrics.footnotes.separator,
      );
      for (const region of ['header', 'footer'] as const) {
        const planned = metrics[region];
        const at = `${scope ?? 'document'} ${region}`;
        expect(drawn(scope, `--doc-page-${region}-content-gap`), `${at} gap`).toBeCloseTo(
          planned.gap,
        );
        expect(drawn(scope, `--doc-page-${region}-height`), `${at} height`).toBeCloseTo(
          planned.minHeight,
        );
      }
    }
  });
  it("DOCE-PAGINATION-10.4 plans a page's content height as the stylesheet draws it, with no page size none", () => {
    const template = mergeTemplateFiles(BASE_TEMPLATE, {
      formatVersion: 1,
      id: 'regions',
      header: { height: '24pt', spacingToContent: '8pt' },
      footer: { height: '12pt', spacingToContent: '6pt' },
    });
    const drawn = templateProperties(template);
    const px = (name: string) => Number.parseFloat(lengthToCssPx(drawn[name]) ?? '0px');
    const body =
      px('--doc-page-height') -
      px('--doc-page-margin-top') -
      px('--doc-page-margin-bottom') -
      px('--doc-page-header-height') -
      px('--doc-page-header-content-gap') -
      px('--doc-page-footer-height') -
      px('--doc-page-footer-content-gap');
    expect(body).toBeGreaterThan(0);
    expect(blockMetrics(template).pageBody).toBeCloseTo(body);
    const sizeless: TemplateFile = { formatVersion: 1, id: 'sizeless' };
    expect(blockMetrics(sizeless).pageBody).toBe(Infinity);
  });
});
