import { describe, expect, it } from 'vitest';
import { readOutputSpec } from './html-output.js';

describe('html output beside a page', () => {
  it('DOCE-FORMAT-6.4 refuses a spec that is a DOM node', () => {
    expect(() => readOutputSpec(document.createElement('p'))).toThrow(
      'A static render needs output specs, not DOM nodes.',
    );
  });
});
