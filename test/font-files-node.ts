// The reference faces and HarfBuzz read from the dev dependencies in Node, for the font-file
// measurer's tests: the same WOFF files the labs serve from `labs/build/fonts/`.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { ServedFace } from '../src/layout-engine/font-files/faces.js';
import { isBoolean, isNumber, isString } from '../src/utils/value-guards.js';
import { REFERENCE_FACES } from './font-files-reference.js';
import { jsonListAt, jsonRecordAt, parseJson } from './json.js';

const require = createRequire(import.meta.url);
const packageDir = (name: string) => dirname(require.resolve(`${name}/package.json`));

function fontPath(file: string): string {
  if (file.startsWith('KaTeX_')) return join(packageDir('katex'), 'dist', 'fonts', file);
  const name = file.startsWith('geist-mono') ? '@fontsource/geist-mono' : '@fontsource/geist';
  return join(packageDir(name), 'files', file);
}

const bytesOf = (path: string) => new Uint8Array(readFileSync(path));

/** harfbuzzjs's `harfbuzz.wasm`. */
export function harfBuzzWasm(): Uint8Array<ArrayBuffer> {
  return bytesOf(join(dirname(require.resolve('harfbuzzjs')), 'harfbuzz.wasm'));
}

/** The reference faces with their bytes. */
export function referenceFaces(): ServedFace[] {
  return REFERENCE_FACES.map(({ file, ...face }) => ({ ...face, bytes: bytesOf(fontPath(file)) }));
}

// From the module's file URL, so the path is right on Windows too (DOCE-PAGINATION-12.1 runs there).
const scriptFontsDir = join(import.meta.dirname, 'fixtures', 'fonts');

/** The script fonts of test/fixtures/fonts/, each with its unicode-range. */
export function scriptFaces(): ServedFace[] {
  const listed = jsonListAt(parseJson(readFileSync(join(scriptFontsDir, 'faces.json'), 'utf8')));
  return listed.map((each) => {
    const { family, weight, italic, file, unicodeRange } = jsonRecordAt(each);
    if (!isString(family) || !isNumber(weight) || !isBoolean(italic) || !isString(file))
      throw new TypeError('faces.json lists a face without its family, weight, style or file');
    const face = { family, weight, italic, bytes: bytesOf(join(scriptFontsDir, file)) };
    return isString(unicodeRange) ? { ...face, unicodeRange } : face;
  });
}

/**
 * One of the labs' metric-compatible faces (`arimo`, `cousine`, `tinos`) served under `family`, so
 * two hosts can serve different bytes under one logical family name.
 */
export function fontsourceFaces(face: 'arimo' | 'cousine' | 'tinos', family: string): ServedFace[] {
  return [400, 700].flatMap((weight) =>
    [false, true].map((italic) => ({
      family,
      weight,
      italic,
      bytes: bytesOf(
        join(
          packageDir(`@fontsource/${face}`),
          'files',
          `${face}-latin-${String(weight)}-${italic ? 'italic' : 'normal'}.woff`,
        ),
      ),
    })),
  );
}
