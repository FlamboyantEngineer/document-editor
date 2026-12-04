// Element ids for the labs' sample documents, named in the code and valid in the document: a lab
// document shows how a real one behaves only when its ids have the form the editor keeps
// (DOCE-EDITING-1.1), as an id of another form is replaced at the next change of structure.

/** The element id of a sample's named element: eight hexadecimal digits, the same for each name. */
export function sampleId(name: string): string {
  // 32-bit FNV-1a: short readable names spread over the whole range, so they do not collide.
  let hash = 0x81_1c_9d_c5;
  for (const char of name) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01_00_01_93) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}
