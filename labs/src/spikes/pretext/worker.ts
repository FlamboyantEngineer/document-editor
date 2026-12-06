import { setLayoutScale, setMeasureContext } from '@chenglou/pretext';
import type { Node } from 'prosemirror-model';
import { createFontFileMeasurer } from '../../../../src/layout-engine/font-files/measurer.js';
import type { TextMeasureContext } from '../../../../src/pagination/text-engine-types.js';
import { readFixture } from './fixtures.js';
import { addServedFaces, type FontSetup, labMeasurer } from './fonts.js';
import { type Block, createPreparationCache, indexPages, measureDocument } from './prediction.js';
import type {
  BlockReport,
  LayoutRequest,
  LayoutResult,
  PredictionMessage,
  PredictionReply,
} from './protocol.js';
import { contentHeight } from './settings.js';

if (typeof document !== 'undefined') throw new Error('Prediction must run without a DOM');

// The engine rounds font metrics at the page's device pixel ratio, so a new ratio takes a new one.
let scale: number | undefined;
let measureContext: (() => TextMeasureContext) | undefined;
let cache = createPreparationCache();

// The served fonts, given once by the page: added to the worker's own font set for Canvas, or
// read into HarfBuzz for font-file widths, which then replace Canvas as Pretext's measure.
async function applyFonts({ faces, wasm }: FontSetup) {
  if (labMeasurer === 'canvas') {
    const scope: object = globalThis;
    const fonts = 'fonts' in scope ? scope.fonts : undefined;
    if (!(fonts instanceof FontFaceSet)) throw new Error('The worker has no font set');
    await addServedFaces(fonts, faces);
    return;
  }
  if (!wasm) throw new Error('Font-file widths require HarfBuzz');
  const measurer = await createFontFileMeasurer({ wasm, faces });
  measureContext = () => measurer.createContext();
  setMeasureContext(measureContext);
  cache = createPreparationCache({ scale, measureContext });
}

let doc: Node | undefined;

function report({ path, width, height, lines, children }: Block): BlockReport {
  return { path, width, height, lines, children: children?.map(report) };
}

function predict(request: LayoutRequest): LayoutResult {
  const start = performance.now();
  if (request.scale !== undefined && request.scale !== scale) {
    scale = request.scale;
    setLayoutScale(scale);
    cache = createPreparationCache({ scale, measureContext });
  }
  if (request.file) doc = readFixture(request.file);
  if (!doc) throw new Error('Prediction requires a document first');
  const { blocks, issues } = measureDocument(doc, request.width, cache);
  const prepared = performance.now();
  const room = contentHeight * (request.packedShare ?? 1);
  const index = issues.length ? null : indexPages(blocks, request.width, room);
  const portable = index
    ? {
        width: index.width,
        contentWidth: index.contentWidth,
        contentHeight: index.contentHeight,
        height: index.height,
        pages: index.pages.map((page) =>
          page.map(({ block, from, to, top, height }) => ({
            block: Number(block.path),
            from,
            to,
            width: block.width,
            height,
            top,
          })),
        ),
      }
    : null;
  return {
    index: portable,
    issues,
    measurements: request.verify ? blocks.map(report) : undefined,
    ...cache.stats(),
    prepareMs: prepared - start,
    packMs: performance.now() - prepared,
    measurer: labMeasurer,
  };
}

const errorText = <E>(error: E) => (error instanceof Error ? error.message : String(error));

// Keep setup's outcome for every request. Promise reactions run in posting order, and synchronous
// predictions share the fixture and preparation cache from earlier requests on the worker.
let fontProblem: Promise<string | null> = Promise.resolve(null);

// Sets up the served fonts: null once they are, or what went wrong.
async function fontsSetUp(setup: FontSetup): Promise<string | null> {
  try {
    await applyFonts(setup);
    return null;
  } catch (error) {
    return errorText(error);
  }
}

function reply(
  { id, request }: Extract<PredictionMessage, { id: number }>,
  error: string | null,
): PredictionReply {
  if (error !== null) return { id, error };
  try {
    return { id, result: predict(request) };
  } catch (error) {
    return { id, error: errorText(error) };
  }
}

globalThis.addEventListener('message', ({ data }: MessageEvent<PredictionMessage>) => {
  if ('setup' in data) {
    fontProblem = fontsSetUp(data.setup);
    return;
  }
  void fontProblem.then((error) => globalThis.postMessage(reply(data, error)));
});
