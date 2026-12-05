// The images pasted HTML carries whose bytes come with the paste: images written inline as data
// URIs, and the local files a word processor's HTML names, whose bytes only its RTF flavour of the
// same paste holds, one picture for each such image, in order.

import { decodeBase64 } from '../../utils/base64.js';

/** An image tag of pasted HTML, and the file its bytes make. */
interface PastedImage {
  /** The tag as the HTML writes it. */
  readonly tag: string;
  /** Its bytes as a file, or null when the paste does not carry them. */
  readonly file: File | null;
  /** Its alternative text. */
  readonly alt: string;
}

const imageTag = /<img\b[^>]*>/gi;

const attributeOf = (tag: string, name: string) =>
  new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')
    .exec(tag)
    ?.slice(1)
    .find((value) => value !== undefined) ?? '';

const isDataUri = (src: string) => /^data:image\//i.test(src);

// Whether a tag is an image of math carrying its LaTeX, which is pasted as math, not uploaded.
const isMathTag = (tag: string) => attributeOf(tag, 'data-latex').trim() !== '';
const isLocalFile = (src: string) => /^file:/i.test(src);

/** Whether pasted HTML holds an image whose bytes come with the paste. */
export function hasPastedImages(html: string): boolean {
  return [...html.matchAll(imageTag)].some(([tag]) => {
    if (isMathTag(tag)) return false;
    const src = attributeOf(tag, 'src');
    return isDataUri(src) || isLocalFile(src);
  });
}

/**
 * Whether pasted HTML holds an image of math that carries its LaTeX (`data-latex`, as a math
 * image is copied), which the document's parse rules read back as math rather than a figure.
 */
export function hasPastedMath(html: string): boolean {
  return [...html.matchAll(imageTag)].some(([tag]) => isMathTag(tag));
}

/**
 * Whether pasted HTML holds text. An application that copies content often puts a picture of it on
 * the clipboard beside the HTML; HTML without text is an image copied alone.
 */
export function hasPastedText(html: string): boolean {
  if (html.trim() === '') return false;
  // A parsed document runs no script and loads no image.
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  for (const element of body.querySelectorAll('style, script')) element.remove();
  return (body.textContent ?? '').trim() !== '';
}

const extensions = new Map<string, string>([
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/gif', 'gif'],
  ['image/webp', 'webp'],
  ['image/svg+xml', 'svg'],
]);

const fileOf = (bytes: BlobPart, type: string, index: number) =>
  new File([bytes], `image-${String(index + 1)}.${extensions.get(type) ?? 'img'}`, { type });

function decodeDataUri(src: string, index: number): File | null {
  const match = /^data:([^;,]+)((?:;[^;,]*)*),(.*)$/is.exec(src);
  if (!match) return null;
  const [, type = '', parameters = '', data = ''] = match;
  try {
    if (!/;base64/i.test(parameters)) return fileOf(decodeURIComponent(data), type, index);
    return fileOf(decodeBase64(data), type, index);
  } catch {
    return null;
  }
}

// The text of the RTF group that opens at an index, up to its closing brace.
function groupAt(rtf: string, open: number): string {
  let depth = 0;
  for (let index = open; index < rtf.length; index += 1) {
    if (rtf[index] === '\\') index += 1;
    else if (rtf[index] === '{') depth += 1;
    else if (rtf[index] === '}' && (depth -= 1) === 0) return rtf.slice(open, index + 1);
  }
  return rtf.slice(open);
}

// The PNG and JPEG pictures of RTF, in order; pictures in other formats, such as the metafile a
// word processor writes beside each picture for older readers, are left out.
function rtfPictures(rtf: string): File[] {
  const pictures: File[] = [];
  for (const match of rtf.matchAll(/\{\\pict\b/g)) {
    const group = groupAt(rtf, match.index);
    const type = /\\pngblip\b/.test(group)
      ? 'image/png'
      : /\\jpegblip\b/.test(group)
        ? 'image/jpeg'
        : null;
    // The picture's bytes are its hexadecimal digits, once its inner groups, such as its id, and
    // its control words, such as its size, are left out.
    const digits = group
      .slice(1, -1)
      .replaceAll(/\{[^{}]*\}/g, '')
      .replaceAll(/\\[a-z]+-?\d*\s?/gi, '')
      .replaceAll(/[^\da-fA-F]/g, '');
    if (!type || !digits) continue;
    const bytes = new Uint8Array(Math.floor(digits.length / 2));
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Number.parseInt(digits.slice(index * 2, index * 2 + 2), 16);
    }
    pictures.push(fileOf(bytes, type, pictures.length));
  }
  return pictures;
}

/**
 * The images of pasted HTML whose bytes come with the paste, in order: a data URI decoded, and a
 * local file a word processor names taken from the next picture of the paste's RTF, or null when
 * the RTF holds none for it.
 */
export function pastedImages(html: string, rtf: string): PastedImage[] {
  const pictures = rtfPictures(rtf);
  const images: PastedImage[] = [];
  for (const [tag] of html.matchAll(imageTag)) {
    if (isMathTag(tag)) continue;
    const src = attributeOf(tag, 'src');
    const alt = attributeOf(tag, 'alt');
    if (isDataUri(src)) images.push({ tag, alt, file: decodeDataUri(src, images.length) });
    else if (isLocalFile(src)) images.push({ tag, alt, file: pictures.shift() ?? null });
  }
  return images;
}
