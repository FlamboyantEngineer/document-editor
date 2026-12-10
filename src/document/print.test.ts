// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { BASE_TEMPLATE, type DocumentFile, type StoredNode } from '../model/index.js';
import { type PrintPageOptions, renderPrintPage } from './print.js';

const text = (value: string, marks?: StoredNode['marks']): StoredNode =>
  marks ? { type: 'text', text: value, marks } : { type: 'text', text: value };

const BASELINE = {
  version: 1,
  documentId: 'doc-7',
  numbering: 'SPEC-7',
  title: 'Cited document',
  revision: null,
  revisionLabel: '',
  target: null,
  defaultLabel: 'SPEC-7',
};

const FILE: DocumentFile = {
  formatVersion: 1,
  sections: [
    {
      name: null,
      content: [
        { type: 'heading', attrs: { id: 'a1000001', level: 1 }, content: [text('Scope')] },
        {
          type: 'paragraph',
          attrs: { id: 'a1000002' },
          content: [
            text('See '),
            text('the scope', [{ type: 'reference', attrs: { target: 'a1000001' } }]),
            text(' and '),
            text('SPEC-7', [
              {
                type: 'reference',
                attrs: { referenceType: 'external-document', baseline: JSON.stringify(BASELINE) },
              },
            ]),
            text(' <b>raw</b>'),
            { type: 'footnote', attrs: { id: 'n1' }, content: [text('A note.')] },
          ],
        },
        {
          type: 'figure',
          attrs: { id: 'a1000003', src: 'chart.png', alt: 'Chart', width: 40, height: 30 },
        },
        {
          type: 'paragraph',
          content: [
            {
              type: 'signature',
              attrs: {
                person: 'u1',
                label: 'Ada',
                vector: {
                  viewBox: { width: 10, height: 10 },
                  paths: [{ d: 'M0 0L10 10', fill: false, strokeWidth: 1 }],
                },
              },
            },
          ],
        },
      ],
    },
  ],
};

// The test document's page.
const pageOf = (options?: PrintPageOptions) => renderPrintPage(FILE, BASE_TEMPLATE, options);

describe('renderPrintPage', () => {
  it('DOCE-EDITOR-6.27 renders a stored document as a standalone page with no DOM', () => {
    expect('document' in globalThis).toBe(false);
    const view = pageOf({
      title: 'Notes & plans',
      stylesheets: ['https://example.test/document.css'],
    });
    expect(view.startsWith('<!doctype html>')).toBe(true);
    expect(view).toContain('<title>Notes &amp; plans</title>');
    expect(view).toContain('<link rel="stylesheet" href="https://example.test/document.css">');
    expect(view).toContain(
      'class="de-document-editor" data-mode="reading" data-markup="all" data-print="true"',
    );
    expect(view).toMatch(
      /@page de-static-0 \{ size: [\d.]+px [\d.]+px; margin: [\d.]+px [\d.]+px [\d.]+px [\d.]+px; \}/,
    );
    expect(view).toContain('See ');
    expect(view).toContain(' &lt;b&gt;raw&lt;/b&gt;');
    expect(view).not.toContain('contenteditable');
    expect('document' in globalThis).toBe(false);
  });

  it('DOCE-EDITOR-6.27 DOCE-PAGINATION-2.2 marks the first and last block of each section as the pages do', () => {
    const view = pageOf();
    expect(view).toMatch(/<h1 [^>]*data-edge="start"/u);
    expect(view.match(/data-edge="end"/gu)).toHaveLength(1);
  });

  it('DOCE-EDITOR-6.27 DOCE-TEMPLATES-6.2 draws stored section region geometry in the unpaged print', () => {
    const section = {
      content: [{ type: 'paragraph', content: [text('Body')] }],
      header: { content: [], height: '0px', spacingToContent: '18px' },
    };
    const template = { ...BASE_TEMPLATE, header: { height: '20px', spacingToContent: '5px' } };
    const view = renderPrintPage({ ...FILE, sections: [section] }, template);
    expect(view).toMatch(
      /<div class="pm-section"[^>]*style="[^"]*--doc-page-header-content-gap: 18px; --doc-page-header-height: 0px/u,
    );
    expect(view).toMatch(/<div class="pm-page-header"[^>]*><\/div>/u);
  });

  it('DOCE-EDITOR-6.27 uses the document direction before the template direction on the standalone page', () => {
    const rtl = { ...BASE_TEMPLATE, direction: 'rtl' as const };
    expect(renderPrintPage(FILE, rtl)).toMatch(/<html\b[^>]*\bdir="rtl"/);
    expect(renderPrintPage({ ...FILE, direction: 'ltr' }, rtl)).toMatch(/<html\b[^>]*\bdir="ltr"/);
    expect(renderPrintPage({ ...FILE, direction: 'rtl' }, BASE_TEMPLATE)).toMatch(
      /<html\b[^>]*\bdir="rtl"/,
    );
  });

  it('DOCE-EDITOR-6.27 prints stored variable values in body and headers and the resolved language', () => {
    const variable = { type: 'variable', attrs: { key: 'document.name' } };
    const file: DocumentFile = {
      formatVersion: 1,
      language: 'fr-CA',
      values: { 'document.name': 'Nord & Sud' },
      sections: [
        {
          header: { content: [{ type: 'paragraph', content: [variable] }] },
          content: [
            {
              type: 'paragraph',
              content: [variable, { type: 'variable', attrs: { key: 'missing' } }],
            },
          ],
        },
      ],
    };
    const template = { ...BASE_TEMPLATE, language: 'it' };
    const view = renderPrintPage(file, template);
    expect(view.match(/Nord &amp; Sud/g)).toHaveLength(2);
    expect(view).toMatch(/<html\b[^>]*\blang="fr-CA"/);
    expect(renderPrintPage({ ...file, language: null }, template)).toMatch(
      /<html\b[^>]*\blang="it"/,
    );
    expect(renderPrintPage({ ...file, values: null }, template)).not.toContain('Nord');
  });

  it('DOCE-EDITOR-6.27 keeps the anchors, numbers and links print keeps', () => {
    const view = pageOf({
      citationHref: ({ baseline }) => `https://example.test/${baseline.documentId}`,
    });
    expect(view).toMatch(/<h1[^>]* id="a1000001"[^>]* data-number="1\."/);
    expect(view).toContain('<a href="#a1000001" data-print-link="reference">the scope</a>');
    expect(view).toContain(
      '<a href="https://example.test/doc-7" data-print-link="citation">SPEC-7</a>',
    );
    expect(view).toMatch(
      /<sup[^>]* data-footnote-number="1" id="fnref-n1"[^>]*><a href="#fn-n1" data-print-link="footnote">1<\/a>/,
    );
    expect(view).toMatch(
      /<p[^>]* id="fn-n1"[^>]*><span[^>]*><a href="#fnref-n1" data-print-link="footnote-back">1<\/a>/,
    );
  });

  it('DOCE-EDITOR-6.27 loads images at once from the host address and draws signatures', () => {
    const view = pageOf({
      resolveImage: (src) => `https://assets.example.test/${src}`,
    });
    expect(view).toMatch(/<img[^>]* src="https:\/\/assets\.example\.test\/chart\.png"/);
    expect(view).toMatch(/<img[^>]* loading="eager"/);
    expect(view).toContain(
      '<path d="M0 0L10 10" fill="none" stroke="currentColor" stroke-width="1"></path>',
    );
    expect(view).toContain('<span class="de-signature__name">Ada</span>');
    expect(view).not.toContain('data-signature-vector');
  });

  it('DOCE-EDITOR-6.33 DOCE-EDITOR-6.23 carries the marker print rules and no screen tooltips', () => {
    const view = pageOf();
    expect(view).toContain('::before, [data-print="true"]');
    // Cells stay positioned: their lines are painted from their boxes (DOCE-PAGINATION-10.10).
    expect(view).not.toContain('position: static');
    expect(view).not.toMatch(/ title="/);
  });

  it('DOCE-EDITOR-6.21 prints an abbreviation without its list as its text', () => {
    const file: DocumentFile = {
      formatVersion: 1,
      sections: [
        {
          name: null,
          content: [
            {
              type: 'paragraph',
              content: [
                {
                  type: 'abbreviation',
                  attrs: { entry: 'g1', abbreviation: 'API', expansion: 'Programming interface' },
                },
              ],
            },
          ],
        },
      ],
    };
    const view = renderPrintPage(file, BASE_TEMPLATE);
    expect(view).toContain('data-expansion="Programming interface"');
    expect(view).not.toContain('href="#abbr-g1"');
  });
});

describe('renderPrintPage suggestions', () => {
  // A paragraph with an insertion and a deletion stored with their comment thread's ids and no ids
  // of their own.
  const SUGGESTED: DocumentFile = {
    formatVersion: 1,
    sections: [
      {
        name: null,
        content: [
          {
            type: 'paragraph',
            attrs: { id: 'a1000010' },
            content: [
              text('Text with '),
              text('an insertion', [
                { type: 'insertion', attrs: { thread: 'thread-03', author: 'p-01' } },
              ]),
              text(' and '),
              text('a deletion', [
                { type: 'deletion', attrs: { thread: 'thread-04', author: 'p-01' } },
              ]),
              text('.'),
            ],
          },
        ],
      },
    ],
  };
  const body = (markup: 'all' | 'final' | 'original') =>
    renderPrintPage(SUGGESTED, BASE_TEMPLATE, { markup }).replace(/^.*<body[^>]*>/su, '');

  it('DOCE-EDITOR-6.16 leaves out or unmarks suggestions known only by their thread', () => {
    expect(body('all')).toMatch(/<ins[^>]*>an insertion<\/ins>.*<del[^>]*>a deletion<\/del>/su);
    expect(body('final')).toContain('Text with an insertion and .');
    expect(body('final')).not.toMatch(/<(ins|del)\b/u);
    expect(body('original')).toContain('Text with  and a deletion.');
    expect(body('original')).not.toMatch(/<(ins|del)\b/u);
  });
});
