import { describe, expect, it } from 'vitest';
import { blockBuilders, standInBlockLayout } from '../../../test/layout-engine-fixtures.js';
import type { TemplateFile } from '../../model/index.js';
import { createDocumentSchema } from '../../model/schema/document-schema.js';
import { BASE_TEMPLATE } from '../../model/templates/base-template.js';
import { getTemplatePageMetrics } from '../../model/templates/template-properties.js';

const schema = createDocumentSchema();
const { node, paragraph, heading } = blockBuilders(schema);
const place = { width: 600 };

const template: TemplateFile = {
  ...BASE_TEMPLATE,
  header: { height: '60px', spacingToContent: '12px' },
  footer: { spacingToContent: '9px' },
  footnotes: { separator: { thickness: '2px' }, spacingToContent: '10px', entrySpacing: '4px' },
};

describe('page regions', () => {
  it('DOCE-PAGINATION-10.6 keeps a header at the template’s height, its blocks without margins', () => {
    const { layout } = standInBlockLayout({ template });
    const header = node('page_header', null, [heading(10), paragraph(10)]);
    expect(layout.layoutRegion(header, place)).toEqual({
      ok: true,
      height: 60,
      gap: 12,
      children: [
        { top: 0, bottom: 26, measurement: expect.anything() as unknown },
        { top: 26, bottom: 44, measurement: expect.anything() as unknown },
      ],
    });
    const footer = node('page_footer', null, [paragraph(250)]);
    expect(layout.layoutRegion(footer, place)).toMatchObject({ ok: true, height: 54, gap: 9 });
  });

  it('DOCE-PAGINATION-11.10 cuts a header off at a third of the page between its margins', () => {
    const { layout } = standInBlockLayout({ template });
    const { height, margins } = getTemplatePageMetrics(template);
    const most = (height - margins.top - margins.bottom) / 3;
    const lines = Array.from({ length: 80 }, () => paragraph(10));
    const header = layout.layoutRegion(node('page_header', null, lines), place);
    expect(header).toMatchObject({ ok: true, height: most, gap: 12, clipped: true });
    // Its blocks keep their places, those past the cut too, which the page does not show.
    expect(header.ok && header.children.at(-1)?.bottom).toBeGreaterThan(most);
    const footer = layout.layoutRegion(node('page_footer', null, lines), place);
    expect(footer).toMatchObject({ ok: true, height: most, clipped: true });
    // One that fits is not cut off.
    expect(
      layout.layoutRegion(node('page_header', null, [paragraph(10)]), place),
    ).not.toHaveProperty('clipped');
    // The template's own height holds, even past a third of the page.
    const fixed = standInBlockLayout({
      template: { ...template, header: { height: `${String(most + 40)}px` } },
    }).layout;
    expect(fixed.layoutRegion(node('page_header', null, lines), place)).toMatchObject({
      height: most + 40,
      clipped: true,
    });
  });

  it('DOCE-PAGINATION-10.6 lays a rule in a header out without its margins', () => {
    const { layout } = standInBlockLayout({ template });
    const header = node('page_header', null, [paragraph(10), node('horizontal_rule', null)]);
    const region = layout.layoutRegion(header, place);
    expect(region).toMatchObject({ ok: true, height: 60 });
    expect(region.ok && region.children.map(({ top, bottom }) => [top, bottom])).toEqual([
      [0, 18],
      [18, 20],
    ]);
  });

  it('DOCE-PAGINATION-10.6 keeps the configured height and gap of an empty header or footer', () => {
    const empty = { ok: true, children: [] };
    const { layout } = standInBlockLayout({
      template: { ...template, sections: [{ name: 'main', header: { inherit: true } }] },
    });
    const head = node('page_header', null);
    expect(layout.layoutRegion(head, { ...place, scope: 'main' })).toEqual({
      ...empty,
      height: 60,
      gap: 12,
    });
    expect(layout.layoutRegion(node('page_footer', null), place)).toEqual({
      ...empty,
      height: 0,
      gap: 9,
    });
    const defaults = standInBlockLayout({ template: BASE_TEMPLATE }).layout;
    expect(defaults.layoutRegion(head, place)).toEqual({ ...empty, height: 0, gap: 0 });
    expect(layout.layoutRegion(node('page_footnotes', null), place)).toMatchObject({ height: 0 });
    expect(layout.layoutRegion(node('paragraph', null), place)).toMatchObject({ ok: false });
  });

  it('DOCE-PAGINATION-10.6 sets footnotes under the separator, the template’s spacing apart', () => {
    const { layout } = standInBlockLayout({ template });
    const entry = (length: number) =>
      node('footnote_entry', { footnoteId: 'n1' }, [schema.text('f'.repeat(length))]);
    const area = node('page_footnotes', null, [entry(20), entry(150)]);
    const result = layout.layoutRegion(area, place);
    expect(result).toMatchObject({ ok: true, height: 2 + 10 + 14 + 4 + 28, gap: 0 });
    expect(result.ok && result.children.map(({ top, bottom }) => [top, bottom])).toEqual([
      [0, 14],
      [18, 46],
    ]);
    const { layout: plain } = standInBlockLayout({
      template: { ...template, footnotes: { separator: { enabled: false } } },
    });
    // No separator, and the base spacing of 12pt and 6pt.
    expect(plain.layoutRegion(area, place)).toMatchObject({ height: 16 + 14 + 8 + 28 });
  });

  it('DOCE-PAGINATION-10.6 DOCE-PAGINATION-10.7 lays an entry out with the number it shows', () => {
    // 600px holds 100 characters: the 98 characters of text fit alone, not after "12 ".
    const entry = node('footnote_entry', { footnoteId: 'n1' }, [schema.text('f'.repeat(98))]);
    const area = node('page_footnotes', null, [entry]);
    const unnumbered = standInBlockLayout({ template }).layout.layoutRegion(area, place);
    expect(unnumbered).toMatchObject({ height: 2 + 10 + 14 });
    const { layout } = standInBlockLayout({ template, footnoteOf: () => '12' });
    expect(layout.layoutRegion(area, place)).toMatchObject({ height: 2 + 10 + 28 });
  });
});
