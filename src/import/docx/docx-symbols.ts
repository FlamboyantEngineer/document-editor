// Characters in Word's symbol fonts read as the Unicode characters they show. Symbol and Wingdings
// draw their own glyphs at code points 0x20 to 0xFF (Word stores a `w:sym` at 0xF020 to 0xF0FF),
// which in any other font are other letters or private-use boxes: the Greek letters, operators and
// arrows of Symbol, and the bullets, boxes and ticks of Wingdings people use in documents.

// Symbol, from 0x20 to 0x7E and from 0xA0 to 0xFE; a space where the font has no character.
const SYMBOL_LOW =
  ' !∀#∃%&∋()∗+,−./0123456789:;<=>?≅ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ[∴]⊥_‾αβχδεφγηιϕκλμνοπθρστυϖωξψζ{|}∼';
const SYMBOL_HIGH =
  '€ϒ′≤⁄∞ƒ♣♦♥♠↔←↑→↓°±″≥×∝∂•÷≠≡≈…⏐⎯↵ℵℑℜ℘⊗⊕∅∩∪⊃⊇⊄⊂⊆∈∉∠∇®©™∏√⋅¬∧∨⇔⇐⇑⇒⇓◊〈®©™∑⎛⎜⎝⎡⎢⎣⎧⎨⎩⎪ 〉∫⌠⎮⌡⎞⎟⎠⎤⎥⎦⎫⎬⎭';

// The Wingdings characters documents use, by code.
const WINGDINGS: ReadonlyMap<number, string> = new Map([
  [0x45, '☜'],
  [0x46, '☞'],
  [0x4a, '☺'],
  [0x4c, '☹'],
  [0x6c, '●'],
  [0x6e, '■'],
  [0x6f, '□'],
  [0x71, '❑'],
  [0x72, '❒'],
  [0x75, '◆'],
  [0x76, '❖'],
  [0xa1, '○'],
  [0xa7, '▪'],
  [0xa8, '◻'],
  [0xd8, '➢'],
  [0xfb, '✗'],
  [0xfc, '✔'],
  [0xfd, '☒'],
  [0xfe, '☑'],
]);

function symbolCharacter(code: number): string | null {
  const low = code >= 0x20 && code <= 0x7e ? SYMBOL_LOW[code - 0x20] : undefined;
  const high = code >= 0xa0 && code <= 0xfe ? SYMBOL_HIGH[code - 0xa0] : undefined;
  const character = low ?? high;
  return character && (character !== ' ' || code === 0x20) ? character : null;
}

/** The symbol font a run's or symbol's font name is, if any. */
export function symbolFont(name: string | null | undefined): 'symbol' | 'wingdings' | null {
  const font = name?.trim().toLowerCase();
  return font === 'symbol' || font === 'wingdings' ? font : null;
}

/**
 * The character a code shows in a symbol font, the font's own code (0x20 to 0xFF) or its
 * private-use form (0xF020 to 0xF0FF); null for a code the font shows nothing Unicode has.
 */
export function symbolText(font: 'symbol' | 'wingdings', code: number): string | null {
  const own = code >= 0xf0_00 && code <= 0xf0_ff ? code - 0xf0_00 : code;
  return font === 'symbol' ? symbolCharacter(own) : (WINGDINGS.get(own) ?? null);
}
