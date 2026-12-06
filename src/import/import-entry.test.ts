// @vitest-environment node
import { describe, expect, it } from 'vitest';

describe('the import entry', () => {
  it('DOCE-IMPORT-1.1 loads and composes a document without DOM globals', async () => {
    expect('document' in globalThis).toBe(false);
    const entry = await import('./index.js');
    const file = entry.composeDocumentFile(
      [{ type: 'paragraph', content: [{ type: 'text', text: 'Imported' }] }],
      { template: { formatVersion: 1, id: 'plain' }, newId: () => '0000000a' },
    );
    expect(file.sections).toEqual([
      {
        content: [
          {
            type: 'paragraph',
            attrs: { id: '0000000a' },
            content: [{ type: 'text', text: 'Imported' }],
          },
        ],
      },
    ]);
    expect(entry.selectStoredContent(file, { section: 'none' })).toBeNull();
    expect(entry.readMarkdown('# Read').file.sections[0]?.content[0]?.type).toBe('heading');
    expect(entry.readDocx).toBeTypeOf('function');
    expect(entry.getImportWarningGroup('caption-numbered')).toBe('applied');
    expect(entry.DEFAULT_ZIP_LIMITS.files).toBe(10_000);
    expect(entry.DEFAULT_ZIP_LIMITS.totalBytes).toBe(100 * 1024 * 1024);
    expect(entry.DEFAULT_DOCX_LIMITS).toMatchObject({
      xmlBytes: 10 * 1024 * 1024,
      xmlDepth: 256,
      outputBytes: 10 * 1024 * 1024,
    });
    expect('window' in globalThis).toBe(false);
  });
});
