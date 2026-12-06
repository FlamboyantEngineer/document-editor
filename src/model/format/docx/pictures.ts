// Pictures as Word's: each figure's and inline image's file embedded once in the package's media,
// drawn in line at its size in the document, narrowed whole to the width it stands in. The writer
// runs anywhere, a server too, so it reads no address: a `data:` address holds its bytes, and the
// host hands in the bytes of any other (`DocxOptions.images`). A picture without bytes a word
// processor shows, an SVG among them, is left out and reported.

import { isString } from '../../../utils/value-guards.js';
import { SIGNATURE_DRAWING } from '../../pagination/signature-size.js';
import { type ImageSize, imageSizeOf, wholeSize } from '../../schema/image-size.js';
import { formatSignatureSvg, type SignatureVector } from '../../signature-vector.js';
import type { StoredNode } from '../document-format.js';
import { getAssetAddress } from '../writer-values.js';
import { escapeXml } from './word-xml.js';
import type { Writing } from './writing.js';

/** A picture's file, as the host hands it in for an address. */
export interface DocxImage {
  readonly bytes: Uint8Array;
}

/** The file at an address, or nothing when the host has none to give. */
export type DocxImages = (address: string) => DocxImage | null | undefined;

/** A picture file the package holds: where, in which format, and its natural size. */
export interface MediaFile {
  /** Its path in the package, from `word/`, such as `media/image1.png`. */
  readonly path: string;
  readonly bytes: Uint8Array;
  readonly extension: string;
  readonly contentType: string;
  readonly natural: ImageSize | null;
}

/** The pictures a document embeds, each file once by its address, and the drawings it numbers. */
export interface Pictures {
  readonly images: DocxImages | undefined;
  readonly files: Map<string, MediaFile | null>;
  drawings: number;
}

/** A document's pictures, with nothing embedded yet. */
export function createPictures(images: DocxImages | undefined): Pictures {
  return { images, files: new Map(), drawings: 0 };
}

// The formats every word processor draws, by the bytes they start with.
const FORMATS: readonly { extension: string; type: string; magic: readonly number[] }[] = [
  { extension: 'png', type: 'image/png', magic: [0x89, 0x50, 0x4e, 0x47] },
  { extension: 'jpeg', type: 'image/jpeg', magic: [0xff, 0xd8, 0xff] },
  { extension: 'gif', type: 'image/gif', magic: [0x47, 0x49, 0x46, 0x38] },
  { extension: 'bmp', type: 'image/bmp', magic: [0x42, 0x4d] },
];

const formatOf = (bytes: Uint8Array) =>
  FORMATS.find(({ magic }) => magic.every((byte, index) => bytes[index] === byte));

const DATA = /^data:([^,]*),/i;

// The bytes a `data:` address holds, or null for another address or one that does not decode.
function dataBytes(address: string): Uint8Array | null {
  const match = DATA.exec(address);
  if (!match) return null;
  const body = address.slice(match[0].length);
  try {
    return (match[1] ?? '').toLowerCase().endsWith(';base64')
      ? Uint8Array.from(atob(body.replaceAll(/\s+/g, '')), (char) => char.charCodeAt(0))
      : new TextEncoder().encode(decodeURIComponent(body));
  } catch {
    return null;
  }
}

/** The file of the picture at an address, embedded once; null when it has none a word processor draws. */
function mediaFile(pictures: Pictures, address: string): MediaFile | null {
  if (!address) return null;
  const known = pictures.files.get(address);
  if (known !== undefined) return known;
  // A `data:` address's own bytes, unless a word processor cannot draw them (an SVG): then the
  // host's, which may draw it as a picture one can.
  const own = dataBytes(address);
  const bytes = own && formatOf(own) ? own : (pictures.images?.(address)?.bytes ?? null);
  const format = bytes && formatOf(bytes);
  const embedded = [...pictures.files.values()].filter(Boolean).length;
  const file =
    bytes && format
      ? {
          path: `media/image${String(embedded + 1)}.${format.extension}`,
          bytes,
          extension: format.extension,
          contentType: format.type,
          natural: wholeSize(imageSizeOf(bytes)),
        }
      : null;
  pictures.files.set(address, file);
  return file;
}

/** Where a picture stands: the width it may take, in pixels, and whether it fills that width. */
interface Place {
  readonly width?: number | undefined;
  readonly fill?: boolean | undefined;
}

// The size a picture is drawn at, in pixels: its own, else its file's, narrowed whole to the width
// it stands in, or scaled whole across it when it fills it.
function drawnSize(own: StoredNode['attrs'], file: MediaFile, place: Place): ImageSize | null {
  const size =
    wholeSize({ width: Number(own?.width), height: Number(own?.height) }) ?? file.natural;
  if (!size) return null;
  const { width } = place;
  if (width === undefined || (!place.fill && size.width <= width)) return size;
  return { width, height: (size.height * width) / size.width };
}

// English Metric Units in a CSS pixel, as drawings are sized.
const EMU_PER_PIXEL = 9525;

const emu = (pixels: number) => String(Math.max(1, Math.round(pixels * EMU_PER_PIXEL)));

const DRAWING = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const PICTURE = 'http://schemas.openxmlformats.org/drawingml/2006/picture';
const PLACING = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';

/** What a drawing shows: its file's relationship, its size, its description and its number. */
interface Drawing {
  readonly relationship: string;
  readonly size: ImageSize;
  readonly alt: string;
  readonly id: number;
}

/** A run drawing a picture in line with the text, as Word writes one. */
function drawingRun({ relationship, size, alt, id }: Drawing): string {
  const cx = emu(size.width);
  const cy = emu(size.height);
  const name = `Picture ${String(id)}`;
  const described = `id="${String(id)}" name="${name}" descr="${escapeXml(alt)}"`;
  return [
    '<w:r><w:drawing>',
    `<wp:inline xmlns:wp="${PLACING}" distT="0" distB="0" distL="0" distR="0">`,
    `<wp:extent cx="${cx}" cy="${cy}"/>`,
    '<wp:effectExtent l="0" t="0" r="0" b="0"/>',
    `<wp:docPr ${described}/>`,
    `<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="${DRAWING}" noChangeAspect="1"/></wp:cNvGraphicFramePr>`,
    `<a:graphic xmlns:a="${DRAWING}"><a:graphicData uri="${PICTURE}">`,
    `<pic:pic xmlns:pic="${PICTURE}">`,
    `<pic:nvPicPr><pic:cNvPr ${described}/><pic:cNvPicPr><a:picLocks noChangeAspect="1"/></pic:cNvPicPr></pic:nvPicPr>`,
    `<pic:blipFill><a:blip r:embed="${relationship}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`,
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>`,
    '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>',
  ].join('');
}

/** The relationship id of a part's picture file, by its number from 1. */
export const mediaId = (index: number): string => `rIdImage${String(index)}`;

/**
 * A picture node's run: drawn at its size, narrowed to the width it stands in, or across that width
 * when it fills it; `[Picture: <alt>]` when it has no file to draw, which is reported left out.
 */
export function pictureRun(node: StoredNode, writing: Writing, place: Place = {}): string {
  const alt = isString(node.attrs?.alt) ? node.attrs.alt : '';
  const file = mediaFile(writing.pictures, getAssetAddress(node, writing.values));
  const width =
    place.width ?? (writing.textWidth === undefined ? undefined : writing.textWidth / 15);
  const size = file && drawnSize(node.attrs, file, { ...place, width });
  if (!file || !size) {
    writing.leftOut({ type: node.type, reason: 'image-unavailable' });
    const shown = `[Picture${alt ? `: ${alt}` : ''}]`;
    return `<w:r><w:t xml:space="preserve">${escapeXml(shown)}</w:t></w:r>`;
  }
  return embeddedRun(file, { size, alt }, writing);
}

// A file's drawing, the file related once from the part being written.
function embeddedRun(
  file: MediaFile,
  shown: { readonly size: ImageSize; readonly alt: string },
  writing: Writing,
): string {
  if (!writing.media.includes(file.path)) writing.media.push(file.path);
  writing.pictures.drawings += 1;
  return drawingRun({
    relationship: mediaId(writing.media.indexOf(file.path) + 1),
    ...shown,
    id: writing.pictures.drawings,
  });
}

/**
 * A drawn signature's strokes as a picture, fitted whole into the box the editor draws them in
 * (`SIGNATURE_DRAWING`): the host draws them from their SVG, handed it as a `data:` address
 * (`DocxOptions.images`). Null when the host draws none.
 */
export function signaturePictureRun(
  vector: SignatureVector | null,
  alt: string,
  writing: Writing,
): string | null {
  const svg = vector && formatSignatureSvg(vector, alt);
  const file = svg && mediaFile(writing.pictures, `data:image/svg+xml,${encodeURIComponent(svg)}`);
  const natural = file ? file.natural : null;
  if (!file || !natural) return null;
  const scale = Math.min(
    SIGNATURE_DRAWING.width / natural.width,
    SIGNATURE_DRAWING.height / natural.height,
  );
  const size = { width: natural.width * scale, height: natural.height * scale };
  return embeddedRun(file, { size, alt }, writing);
}
