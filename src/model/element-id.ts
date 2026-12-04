// The form of an element id and how a fresh one is made, shared by the editor, the stored format
// and the importers (DOCE-EDITING-1.1). It reads no DOM, so a server makes the same ids.

/** What an element id looks like: eight lower-case hexadecimal digits. */
export const ELEMENT_ID_PATTERN = /^[a-f0-9]{8}$/;

/** A fresh random element id. */
export function createElementId(): string {
  const [value = 0] = crypto.getRandomValues(new Uint32Array(1));
  return value.toString(16).padStart(8, '0');
}

/** An element id made from a text, the same for every reader: eight hex digits of its FNV-1a hash. */
export function derivedId(text: string): string {
  let hash = 0x81_1c_9d_c5;
  for (const char of text) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01_00_01_93) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}
