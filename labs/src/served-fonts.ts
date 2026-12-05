// The labs' fonts host (DOCE-HOST-1.14.1): HarfBuzz and the font files in
// `labs/build/fonts/`. The regression templates name Arial, Courier New and the generic serif, which
// the labs serve as Arimo, Cousine and Tinos (as Times New Roman), faces with the same metrics, so
// documents keep their look on every machine; Lab Geist and Lab Geist Mono are Geist's own. The
// labs' templates also name Georgia, served as Tinos too, so a font written in a template field is
// the one its preview draws: a family no file serves is drawn in the body family. A
// generic keyword is answered with the faces of the family it stands for. Every file is fetched
// once and kept.

import type {
  FontFaceFile,
  FontFiles,
  FontsAdapter,
  UnservedCharacters,
} from '../../src/host/index.js';

type Style = 'normal' | 'italic';

// The files of a family's four faces: regular, bold, and their italics.
const faces = (prefix: string) =>
  [400, 700].flatMap((weight) =>
    (['normal', 'italic'] as const).map((style: Style) => ({
      weight,
      style,
      file: `${prefix}-latin-${String(weight)}-${style}.woff`,
    })),
  );

type Families = ReadonlyMap<string, ReturnType<typeof faces>>;

const FAMILIES: Families = new Map([
  ['arial', faces('arimo')],
  ['courier new', faces('cousine')],
  ['times new roman', faces('tinos')],
  ['georgia', faces('tinos')],
  ['lab geist', faces('geist')],
  ['lab geist mono', faces('geist-mono')],
]);

// Other files under the same families: Cousine for every family, so a host that swaps its fonts,
// or a second surface that draws other files under a family, is told apart (DOCE-PAGINATION-12.7,
// DOCE-PAGINATION-12.8).
const COUSINE_FAMILIES: Families = new Map(
  [...FAMILIES.keys()].map((family) => [family, faces('cousine')]),
);

const GENERICS = new Map([
  ['monospace', 'Courier New'],
  ['sans-serif', 'Arial'],
  ['serif', 'Times New Roman'],
]);

const kept = new Map<string, Promise<ArrayBuffer>>();

function bytesOf(file: string): Promise<ArrayBuffer> {
  let bytes = kept.get(file);
  if (!bytes) {
    bytes = fetch(new URL(`build/fonts/${file}`, document.baseURI)).then((response) => {
      if (!response.ok) throw new Error(`Cannot load ${file}`);
      return response.arrayBuffer();
    });
    // A file that failed is fetched again when next asked for, as a host would.
    bytes.catch(() => kept.delete(file));
    kept.set(file, bytes);
  }
  return bytes;
}

const key = (family: string) =>
  family
    .trim()
    .replaceAll(/^["']|["']$/gu, '')
    .toLowerCase();

async function filesOf(families: readonly string[], served: Families): Promise<FontFaceFile[]> {
  const named = families.map((family) => GENERICS.get(key(family)) ?? family);
  const listed = [...new Set(named)].flatMap((family) =>
    (served.get(key(family)) ?? []).map((face) => ({ ...face, family })),
  );
  return Promise.all(
    listed.map(async ({ file, ...face }) => ({ ...face, bytes: await bytesOf(file) })),
  );
}

/** How many file requests the labs' fonts hosts were asked, and how many they have answered. */
export const LAB_FONT_REQUESTS = { asked: 0, answered: 0 };

/** What the editors told the labs' fonts hosts no served face draws, in order (DOCE-HOST-1.14.3). */
export const LAB_UNSERVED: UnservedCharacters[] = [];

// A fonts host serving `served`, its files `delay` ms after they are asked for, the first `failing`
// file requests failing as a host offline for a moment would.
function labFonts(served: Families, { delay = 0, failing = 0 } = {}): FontsAdapter {
  const later = () =>
    new Promise((resolve) => {
      setTimeout(resolve, delay);
    });
  let failures = failing;
  return {
    load: (families) => Promise.resolve({ ok: true, value: families }),
    unserved: (report) => {
      LAB_UNSERVED.push(report);
    },
    async shaper() {
      return { ok: true, value: await bytesOf('harfbuzz.wasm') };
    },
    async files(families) {
      LAB_FONT_REQUESTS.asked += 1;
      try {
        if (failures > 0) {
          failures -= 1;
          return { ok: false, error: { kind: 'unavailable' } };
        }
        const files = await filesOf(families, served);
        if (delay) await later();
        return { ok: true, value: { faces: files, generics: Object.fromEntries(GENERICS) } };
      } finally {
        LAB_FONT_REQUESTS.answered += 1;
      }
    },
  };
}

/** The labs' fonts host: the template's faces load at once, and their files serve Pretext. */
export const LAB_FONTS: FontsAdapter = labFonts(FAMILIES);

/** A host serving Cousine's files under every family `LAB_FONTS` serves. */
export const COUSINE_FONTS: FontsAdapter = labFonts(COUSINE_FAMILIES);

/** `LAB_FONTS`, its files a second after they are asked for, as a slow host's. */
export const SLOW_LAB_FONTS: FontsAdapter = labFonts(FAMILIES, { delay: 1000 });

/** `LAB_FONTS`, its first file request failing, as a host offline for a moment. */
export const FLAKY_LAB_FONTS: FontsAdapter = labFonts(FAMILIES, { failing: 1 });

/** Cousine's files for the families of `fonts`' faces, as another host serves them. */
export async function cousineFiles(fonts: FontFiles): Promise<FontFiles> {
  const files = await filesOf(
    fonts.faces.map((face) => face.family),
    COUSINE_FAMILIES,
  );
  return { ...fonts, faces: files };
}
