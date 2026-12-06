// The font-file measurer as one value: HarfBuzz from the host's wasm bytes, the host's served font
// files, and a factory of Canvas-shaped contexts for Pretext's `setMeasureContext`. Everything
// reaches it as bytes, so it runs the same in a page, a worker or Node, and fetches nothing.

import type { FontFiles, FontShaper } from '../../host/font-adapters.js';
import { uniqueFontFaces } from '../../utils/font-keys.js';
import type { ReserveCluster } from '../reserved-boxes.js';
import { reserveUnserved } from './cluster-faces.js';
import { createFaceSet, type ServedFace } from './faces.js';
import { createHarfBuzz } from './harfbuzz.js';
import { type FontFaceProblem, type ReadFace, readHostFaces } from './host-faces.js';
import {
  createFontFileContext,
  createMeasureProblems,
  type FontFileContext,
  type MeasureProblems,
} from './measure-context.js';
import { readWoff } from './woff.js';

interface FontFileMeasurerOptions {
  /** harfbuzzjs's `harfbuzz.wasm`, as bytes or compiled. */
  readonly wasm: FontShaper;
  /** The served font files, WOFF or OpenType. */
  readonly faces: readonly ServedFace[];
  /** The served family each generic keyword (`monospace`, `serif`) stands for. */
  readonly generics?: Readonly<Record<string, string>>;
}

export interface FontFileMeasurer {
  createContext(): FontFileContext;
  readonly problems: MeasureProblems;
  /**
   * The width a cluster its contexts cannot measure takes (no served face draws it whole), for the
   * layout engine's `reserve` option; null for one they measure (DOCE-PAGINATION-12.4).
   */
  readonly reserve: ReserveCluster;
  /** Bytes of the WebAssembly heap, font data included. */
  heapBytes(): number;
  /**
   * Adds the faces a host served later (DOCE-HOST-1.14), leaving out with a problem each it cannot
   * read; contexts measure with them from their next measure.
   */
  addFiles(files: FontFiles): Promise<readonly FontFaceProblem[]>;
  /** Installs decoded host files after the drawing surface has accepted them. */
  addFaces(faces: readonly ReadFace[], generics?: FontFiles['generics']): void;
  /** Measures `name` with a served family's faces (DOCE-PAGINATION-12.8). */
  alias(name: string, family: string): void;
  /**
   * Tells `listener` each code point no served face draws, the first time it is measured or a
   * cluster holding it is reserved (DOCE-HOST-1.14.3); gives the function that stops telling.
   */
  onMissing: (listener: (code: number) => void) => () => void;
}

const unpacked = (faces: readonly ServedFace[]) =>
  Promise.all(faces.map(async (face) => ({ ...face, bytes: await readWoff(face.bytes) })));

export async function createFontFileMeasurer({
  wasm,
  faces,
  generics,
}: FontFileMeasurerOptions): Promise<FontFileMeasurer> {
  const harfBuzz = await createHarfBuzz(wasm);
  const faceSet = createFaceSet(harfBuzz, await unpacked(faces), generics);
  const listeners = new Set<(code: number) => void>();
  const tell = (code: number) => {
    for (const listener of Array.from(listeners)) listener(code);
  };
  const problems = createMeasureProblems(tell);
  const reserve = reserveUnserved(faceSet);
  // A cluster no served face draws whole takes a reserved box; its characters are missing.
  const reserving = Object.assign(
    (cluster: string, font: string) => {
      const width = reserve(cluster, font);
      if (width !== null)
        for (const character of cluster) problems.missingGlyphs.add(character.codePointAt(0) ?? 0);
      return width;
    },
    { none: reserve.none },
  );
  const kept = new Set<string>();
  const addFaces: FontFileMeasurer['addFaces'] = (faces, generics) => {
    const fresh = uniqueFontFaces(faces, (face) => face.key).filter((face) => !kept.has(face.key));
    faceSet.add(fresh, generics);
    for (const face of fresh) kept.add(face.key);
  };
  return {
    createContext: () => createFontFileContext(faceSet, problems),
    problems,
    reserve: reserving,
    heapBytes: () => harfBuzz.heapBytes(),
    async addFiles(files) {
      const { faces, problems } = await readHostFaces(files);
      addFaces(faces, files.generics);
      return problems;
    },
    addFaces,
    alias: (name, family) => faceSet.alias(name, family),
    onMissing(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/**
 * The measurer from what a host serves under Pretext layout: its shaper and its first font files,
 * with a problem for each face it left out.
 */
export async function createHostMeasurer(
  shaper: FontShaper,
  files: FontFiles,
): Promise<{ measurer: FontFileMeasurer; problems: readonly FontFaceProblem[] }> {
  const measurer = await createFontFileMeasurer({ wasm: shaper, faces: [] });
  const problems = await measurer.addFiles(files);
  return { measurer, problems };
}
