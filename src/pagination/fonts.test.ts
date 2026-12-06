import { describe, expect, it, vi } from 'vitest';
import type { FontsAdapter } from '../host/index.js';
import { TEMPLATE_FORMAT_VERSION, type TemplateFile } from '../model/index.js';
import { FONT_TIMEOUT, listTemplateFontFamilies, loadTemplateFonts } from './fonts.js';

const template: TemplateFile = {
  formatVersion: TEMPLATE_FORMAT_VERSION,
  id: 'fonts',
  styles: {
    paragraph: { font: 'Sample Serif', size: '11pt' },
    heading1: { font: '"Sample Sans", serif' },
    heading2: { font: 'Sample Serif' },
  },
  sections: [{ name: 'Annex', styles: { codeBlock: { font: 'Sample Mono' } } }],
};

// A template that sets no font.
const plain: TemplateFile = { formatVersion: TEMPLATE_FORMAT_VERSION, id: 'plain' };

describe('template fonts', () => {
  it('DOCE-PAGINATION-5.6 names each font family a template uses once', () => {
    expect(listTemplateFontFamilies(template)).toEqual([
      'Sample Serif',
      'Sample Sans',
      'serif',
      'Sample Mono',
    ]);
    expect(listTemplateFontFamilies(plain)).toEqual([]);
  });

  it('DOCE-PAGINATION-5.6 DOCE-HOST-1.14 asks the host to load them, within the timeout', async () => {
    const load = vi.fn<FontsAdapter['load']>(async (families) => ({ ok: true, value: families }));
    await loadTemplateFonts({ load }, template);
    expect(load).toHaveBeenCalledWith(['Sample Serif', 'Sample Sans', 'serif', 'Sample Mono'], {
      timeout: FONT_TIMEOUT,
    });
    expect(loadTemplateFonts(undefined, template)).toBeUndefined();
    expect(loadTemplateFonts({ load }, plain)).toBeUndefined();
  });
});
