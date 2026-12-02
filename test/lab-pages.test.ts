// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const LABS = join(process.cwd(), 'labs');

// The content of each meta tag a page's head names, by its name.
function metas(html: string, name: string): string[] {
  const pattern = new RegExp(`<meta\\s+name="${name}"\\s+content="([^"]*)"`, 'g');
  return [...html.matchAll(pattern)].map((match) => match[1] ?? '');
}

describe('the lab pages', () => {
  const pages = readdirSync(LABS).filter((file) => file.endsWith('.html'));

  it('DOCE-LABS-1.2 declare the phone viewport and one description of their own', () => {
    expect(pages.length).toBeGreaterThan(10);
    const wrong = pages.flatMap((page) => {
      const html = readFileSync(join(LABS, page), 'utf8');
      const viewport = metas(html, 'viewport');
      const descriptions = metas(html, 'description');
      return viewport.length === 1 &&
        viewport[0] === 'width=device-width, initial-scale=1' &&
        descriptions.length <= 1
        ? []
        : [
            `${page}: viewport ${JSON.stringify(viewport)}, ${String(descriptions.length)} descriptions`,
          ];
    });
    expect(wrong).toEqual([]);
  });

  it('DOCE-LABS-1.2 describe each lab differently', () => {
    const seen = new Map<string, string>();
    const repeated = pages.flatMap((page) => {
      const [description] = metas(readFileSync(join(LABS, page), 'utf8'), 'description');
      if (description === undefined) return [];
      const first = seen.get(description);
      seen.set(description, first ?? page);
      return first ? [`${page} repeats ${first}`] : [];
    });
    expect(repeated).toEqual([]);
  });
});
