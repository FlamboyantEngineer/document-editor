// HarfBuzz's WebAssembly exports, each checked to be a function (or the memory) the module must
// export, so the shaper calls them typed.

import { isFunction } from '../../utils/value-guards.js';

/** A byte offset into the module's heap. */
export type Pointer = number;

/** The functions and memory HarfBuzz's module exports that the shaper calls. */
export interface Exports {
  readonly memory: WebAssembly.Memory;
  malloc(size: number): Pointer;
  free(pointer: Pointer): void;
  __wasm_call_ctors?: () => void;
  hb_blob_create(
    data: Pointer,
    length: number,
    mode: number,
    user: Pointer,
    destroy: Pointer,
  ): Pointer;
  hb_face_create(blob: Pointer, index: number): Pointer;
  hb_face_get_upem(face: Pointer): number;
  hb_ot_color_has_layers(face: Pointer): number;
  hb_ot_color_has_paint(face: Pointer): number;
  hb_ot_color_has_png(face: Pointer): number;
  hb_font_create(face: Pointer): Pointer;
  hb_font_get_nominal_glyph(font: Pointer, codePoint: number, glyph: Pointer): number;
  hb_font_get_glyph_h_advance(font: Pointer, glyph: number): number;
  hb_font_get_glyph_extents(font: Pointer, glyph: number, extents: Pointer): number;
  hb_font_get_h_extents(font: Pointer, extents: Pointer): number;
  hb_buffer_create(): Pointer;
  hb_buffer_clear_contents(buffer: Pointer): void;
  hb_buffer_add_utf16(
    buffer: Pointer,
    text: Pointer,
    length: number,
    offset: number,
    count: number,
  ): void;
  hb_buffer_set_language(buffer: Pointer, language: Pointer): void;
  hb_language_from_string(text: Pointer, length: number): Pointer;
  hb_buffer_guess_segment_properties(buffer: Pointer): void;
  hb_buffer_set_script(buffer: Pointer, script: number): void;
  hb_buffer_set_direction(buffer: Pointer, direction: number): void;
  hb_script_from_string(text: Pointer, length: number): number;
  hb_buffer_get_length(buffer: Pointer): number;
  hb_buffer_get_glyph_infos(buffer: Pointer, length: Pointer): Pointer;
  hb_buffer_get_glyph_positions(buffer: Pointer, length: Pointer): Pointer;
  hb_feature_from_string(text: Pointer, length: number, feature: Pointer): number;
  hb_shape(font: Pointer, buffer: Pointer, features: Pointer, count: number): void;
}

// A function a WebAssembly module exports: its arguments and result are numbers (i32 and f64).
type NativeCall = (...args: number[]) => number;

const isNativeCall = (value: WebAssembly.ExportValue | undefined): value is NativeCall =>
  isFunction(value);

// HarfBuzz's exports, each checked to be what the module must export.
export function nativeExports(exports: WebAssembly.Exports): Exports {
  const call = (name: string): NativeCall => {
    const exported = exports[name];
    if (!isNativeCall(exported)) throw new Error(`HarfBuzz exports no ${name}`);
    return exported;
  };
  const { memory, __wasm_call_ctors: constructors } = exports;
  if (!(memory instanceof WebAssembly.Memory)) throw new Error('HarfBuzz exports no memory');
  return {
    memory,
    __wasm_call_ctors: isNativeCall(constructors) ? constructors : undefined,
    malloc: call('malloc'),
    free: call('free'),
    hb_blob_create: call('hb_blob_create'),
    hb_face_create: call('hb_face_create'),
    hb_face_get_upem: call('hb_face_get_upem'),
    hb_ot_color_has_layers: call('hb_ot_color_has_layers'),
    hb_ot_color_has_paint: call('hb_ot_color_has_paint'),
    hb_ot_color_has_png: call('hb_ot_color_has_png'),
    hb_font_create: call('hb_font_create'),
    hb_font_get_nominal_glyph: call('hb_font_get_nominal_glyph'),
    hb_font_get_glyph_h_advance: call('hb_font_get_glyph_h_advance'),
    hb_font_get_glyph_extents: call('hb_font_get_glyph_extents'),
    hb_font_get_h_extents: call('hb_font_get_h_extents'),
    hb_buffer_create: call('hb_buffer_create'),
    hb_buffer_clear_contents: call('hb_buffer_clear_contents'),
    hb_buffer_add_utf16: call('hb_buffer_add_utf16'),
    hb_buffer_set_language: call('hb_buffer_set_language'),
    hb_language_from_string: call('hb_language_from_string'),
    hb_buffer_guess_segment_properties: call('hb_buffer_guess_segment_properties'),
    hb_buffer_set_script: call('hb_buffer_set_script'),
    hb_buffer_set_direction: call('hb_buffer_set_direction'),
    hb_script_from_string: call('hb_script_from_string'),
    hb_buffer_get_length: call('hb_buffer_get_length'),
    hb_buffer_get_glyph_infos: call('hb_buffer_get_glyph_infos'),
    hb_buffer_get_glyph_positions: call('hb_buffer_get_glyph_positions'),
    hb_feature_from_string: call('hb_feature_from_string'),
    hb_shape: call('hb_shape'),
  };
}
