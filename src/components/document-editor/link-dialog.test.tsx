import { describe, expect, it } from 'vitest';
import { linkAddressOf } from './link-dialog.js';

describe('the link dialog address', () => {
  it('DOCE-EDITOR-4.5 takes a whole web, mail or telephone address, trimmed', () => {
    expect(linkAddressOf(' https://example.com/a?b=1#c ')).toBe('https://example.com/a?b=1#c');
    expect(linkAddressOf('http://example.com')).toBe('http://example.com');
    expect(linkAddressOf('mailto:someone@example.com')).toBe('mailto:someone@example.com');
    expect(linkAddressOf('tel:+15550100')).toBe('tel:+15550100');
  });

  it('DOCE-EDITOR-4.5 refuses text that is not an address, and addresses the document cannot store', () => {
    for (const text of [
      '',
      '   ',
      'not a url',
      'example',
      'https://',
      'https:// example.com',
      'javascript:alert(1)',
      'data:text/html,hi',
      'ftp://example.com/file',
    ]) {
      expect(linkAddressOf(text), text).toBeNull();
    }
  });
});
