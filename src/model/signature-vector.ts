// The canonical vector a signature is stored and rendered as: a view box and a list of validated
// path definitions. Raw SVG markup is never stored, so a signature cannot carry script, links or
// styling; parsing reads geometry only and fails closed on anything else. Server-safe.

import { type Fields, isFields, isNumber } from '../utils/value-guards.js';

/** One stroke or filled region; paint resolves to `currentColor` when rendered. */
export interface SignaturePath {
  d: string;
  fill: boolean;
  strokeWidth: number | null;
  /** An SVG transform as its six matrix components `[a, b, c, d, e, f]`. */
  transform?: SignatureMatrix;
}

/** An SVG transform reduced to its six matrix components. */
export type SignatureMatrix = [number, number, number, number, number, number];

/** The stored signature. */
export interface SignatureVector {
  viewBox: { width: number; height: number };
  paths: SignaturePath[];
}

/** The outcome of reading an untrusted value as a signature vector. */
export type SignatureVectorParseResult =
  { ok: true; vector: SignatureVector } | { ok: false; reason: string };

/** Bounds every stored signature keeps. */
export const SIGNATURE_VECTOR_LIMITS = Object.freeze({
  maxPaths: 512,
  maxSinglePathLength: 16 * 1024,
  maxTotalPathLength: 64 * 1024,
  maxViewBoxDimension: 10_000,
  maxStrokeWidth: 1000,
});

/**
 * The whole alphabet of SVG path data. It admits no `<`, `>`, quotes, `&`, parentheses, `:` or
 * `#`, so markup, entities, `url(...)` and script URLs cannot be written in it.
 */
const PATH_GRAMMAR = /^[MmLlHhVvCcSsQqTtAaZz0-9eE+\-.,\s]+$/;

type Failure = { ok: false; reason: string };

const fail = (reason: string): Failure => ({ ok: false, reason });

const isFailure = <V>(value: V | Failure): value is Failure =>
  typeof value === 'object' && value !== null && 'ok' in value;

function isFiniteNumber<V>(value: V): value is V & number {
  return isNumber(value) && Number.isFinite(value);
}

/** Whether a value is path data: non-empty, within bounds, starting with a moveto. */
export function validateSignaturePathData(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return (
    trimmed.length > 0 &&
    trimmed.length <= SIGNATURE_VECTOR_LIMITS.maxSinglePathLength &&
    PATH_GRAMMAR.test(trimmed) &&
    /^[Mm]/.test(trimmed)
  );
}

function readMatrix({ transform: value }: Fields): SignatureMatrix | null {
  if (!Array.isArray(value) || value.length !== 6) return null;
  const items: readonly unknown[] = value;
  const [a, b, c, d, e, f] = items;
  return isFiniteNumber(a) &&
    isFiniteNumber(b) &&
    isFiniteNumber(c) &&
    isFiniteNumber(d) &&
    isFiniteNumber(e) &&
    isFiniteNumber(f)
    ? [a, b, c, d, e, f]
    : null;
}

function isIdentity([a, b, c, d, e, f]: SignatureMatrix): boolean {
  return a === 1 && b === 0 && c === 0 && d === 1 && e === 0 && f === 0;
}

function readViewBox({ viewBox: value }: Fields): SignatureVector['viewBox'] | Failure {
  if (!isFields(value)) return fail('Signature vector requires a viewBox.');
  const { width, height } = value;
  if (!isFiniteNumber(width) || !isFiniteNumber(height) || width <= 0 || height <= 0) {
    return fail('Signature viewBox width and height must be positive numbers.');
  }
  const max = SIGNATURE_VECTOR_LIMITS.maxViewBoxDimension;
  if (width > max || height > max) {
    return fail(`Signature viewBox dimensions must not exceed ${String(max)}.`);
  }
  return { width, height };
}

function readStrokeWidth({ strokeWidth: value }: Fields): number | null | Failure {
  if (value === undefined || value === null) return null;
  if (!isFiniteNumber(value) || value <= 0 || value > SIGNATURE_VECTOR_LIMITS.maxStrokeWidth) {
    return fail('Signature stroke width must be a positive number within bounds.');
  }
  return value;
}

function readPath(entry: Fields): SignaturePath | Failure {
  if (!validateSignaturePathData(entry.d)) {
    return fail('Signature path data contains characters outside the allowed SVG path grammar.');
  }
  const strokeWidth = readStrokeWidth(entry);
  if (isFailure(strokeWidth)) return strokeWidth;
  const path: SignaturePath = { d: entry.d.trim(), fill: entry.fill === true, strokeWidth };
  if (entry.transform !== undefined && entry.transform !== null) {
    const matrix = readMatrix(entry);
    if (!matrix) return fail('Signature path transform must be six finite numbers.');
    if (!isIdentity(matrix)) path.transform = matrix;
  }
  if (!path.fill && path.strokeWidth === null) {
    return fail('Each signature path must be filled or stroked.');
  }
  return path;
}

function readPaths({ paths: value }: Fields): SignaturePath[] | Failure {
  if (!Array.isArray(value) || value.length === 0) {
    return fail('Signature vector requires at least one path.');
  }
  const { maxPaths, maxTotalPathLength } = SIGNATURE_VECTOR_LIMITS;
  if (value.length > maxPaths) {
    return fail(`Signature vector must not exceed ${String(maxPaths)} paths.`);
  }
  const paths: SignaturePath[] = [];
  let total = 0;
  for (const entry of value) {
    if (!isFields(entry)) return fail('Each signature path must be an object.');
    const path = readPath(entry);
    if ('ok' in path) return path;
    total += path.d.length;
    if (total > maxTotalPathLength) {
      return fail(
        `Signature path data must not exceed ${String(maxTotalPathLength)} characters in total.`,
      );
    }
    paths.push(path);
  }
  return paths;
}

/**
 * Reads the fields of an untrusted object (`isFields`) as a signature vector. Any violation
 * rejects the whole value, so a caller never stores a signature it only partly understood.
 */
export function parseSignatureVector(value: Fields): SignatureVectorParseResult {
  const viewBox = readViewBox(value);
  if ('ok' in viewBox) return viewBox;
  const paths = readPaths(value);
  if ('ok' in paths) return paths;
  return { ok: true, vector: { viewBox, paths } };
}

/** The signature vector an untrusted object's fields hold, or null when they hold none. */
export function normalizeSignatureVector(value: Fields): SignatureVector | null {
  const result = parseSignatureVector(value);
  return result.ok ? result.vector : null;
}

/** A signature node, in the editor's schema or in the stored format. */
interface SignatureNode {
  readonly attrs?: Fields | null | undefined;
}

/** The signature vector a signature node stores, or null when it stores none. */
export function signatureVectorOf(node: SignatureNode): SignatureVector | null {
  const stored = node.attrs?.vector;
  return isFields(stored) ? normalizeSignatureVector(stored) : null;
}

const escapeMarkup = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/**
 * A signature vector as SVG markup, drawn in `currentColor` as the editor draws it, for print and
 * static renders without a DOM. Read the stored value with `normalizeSignatureVector` first, so
 * only validated geometry is written. `label` names the image.
 */
export function signatureSvgMarkup(vector: SignatureVector, label = ''): string {
  const { width, height } = vector.viewBox;
  const paths = vector.paths.map((path) => {
    const attrs = [
      `d="${escapeMarkup(path.d)}"`,
      `fill="${path.fill ? 'currentColor' : 'none'}"`,
      `stroke="${path.fill ? 'none' : 'currentColor'}"`,
      path.strokeWidth === null ? '' : `stroke-width="${String(path.strokeWidth)}"`,
      path.transform ? `transform="matrix(${path.transform.join(' ')})"` : '',
    ];
    return `<path ${attrs.filter(Boolean).join(' ')}></path>`;
  });
  const box = `0 0 ${String(width)} ${String(height)}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" role="img" aria-label="${escapeMarkup(label)}">${paths.join('')}</svg>`;
}
