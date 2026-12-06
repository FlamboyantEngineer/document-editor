// Printing a snapshot to PDF in a headless browser, as a server does: the snapshot is loaded in
// the browser's page, which waits until its fonts and images are ready before it prints each page
// on its sheet. The browser is the host's own, reached through the few page methods the common
// browser automation libraries share, so this module imports no browser and no DOM.

/**
 * The options a headless page's `pdf` takes: the print sheets the snapshot names, with colours, and
 * whether the PDF carries bookmarks from the headings and the tags assistive technology reads.
 */
export interface HeadlessPdfOptions {
  readonly preferCSSPageSize: true;
  readonly printBackground: true;
  readonly outline: boolean;
  readonly tagged: boolean;
}

/** A page of a headless browser, such as a Playwright or Puppeteer page. */
export interface HeadlessPage {
  setContent(html: string, options: { waitUntil: 'load' }): Promise<void>;
  /** Runs the print's readiness check in the page and resolves with what it resolves with. */
  evaluate(run: () => Promise<PrintReadiness>): Promise<PrintReadiness>;
  pdf(options: HeadlessPdfOptions): Promise<Uint8Array>;
}

/** How long a headless print waits, and what its PDF carries besides its pages. */
export interface HeadlessPrintOptions {
  /** How long it waits for the page, fonts and images, in milliseconds. Defaults to 30 seconds. */
  readonly timeout?: number | undefined;
  /** Whether the PDF carries bookmarks made from the document's headings; true by default. */
  readonly outline?: boolean | undefined;
  /**
   * Whether the PDF is tagged, with its structure, reading order and language for assistive
   * technology; true by default.
   */
  readonly tagged?: boolean | undefined;
}

/** A page ready to print: its fonts loaded and every image loaded or failed, naming those. */
export interface PrintReadiness {
  readonly failed: readonly string[];
}

// Runs in the browser's page: waits for its fonts and for every image to load or fail. Each face
// the page's text is drawn in is asked for first, such as a face a snapshot holds inline, which
// nothing has loaded yet, so the fonts are never ready before the faces print needs have loaded.
async function waitForPrintReadiness(): Promise<PrintReadiness> {
  const fonts = new Map<string, Set<string>>();
  for (const element of [document.body, ...document.body.querySelectorAll('*')]) {
    const text = [...element.childNodes]
      .flatMap((child) => (child.nodeType === Node.TEXT_NODE ? [child.textContent] : []))
      .join('');
    if (!text) continue;
    const style = getComputedStyle(element);
    const font = `${style.fontStyle} ${style.fontWeight} 16px ${style.fontFamily}`;
    const characters = fonts.get(font) ?? new Set<string>();
    for (const character of text) characters.add(character);
    fonts.set(font, characters);
  }
  // FontFaceSet.load defaults to a space, which can miss Unicode subsets.
  await Promise.all(
    [...fonts].map(([font, characters]) =>
      document.fonts.load(font, [...characters].join('')).catch(() => []),
    ),
  );
  await document.fonts.ready;
  const failed: string[] = [];
  // An image with no address has nothing to load, so it is not one that failed.
  const addressed = [...document.images].filter((image) => image.getAttribute('src'));
  await Promise.all(
    addressed.map(async (image) => {
      try {
        await image.decode();
      } catch {
        failed.push(image.currentSrc || image.src);
      }
    }),
  );
  return { failed };
}

/**
 * The outcome of a headless print: the PDF, with the images that failed to load and print as the
 * editor shows a broken image, or a timeout.
 */
export type HeadlessPrintResult =
  | { ok: true; value: { pdf: Uint8Array; failedImages: readonly string[] } }
  | { ok: false; error: { kind: 'timeout' } };

/**
 * Prints a snapshot (`exportSnapshot`) to PDF in a headless browser's page:
 * loads it, waits for its fonts and images, and prints each page on its section's sheet with its
 * colours and backgrounds, naming the images that failed to load, with bookmarks from its headings
 * and tags unless `outline` or `tagged` is false. Fails, printing nothing, when the page, fonts and
 * images are not ready in time.
 */
export async function printSnapshot(
  page: HeadlessPage,
  html: string,
  { timeout = 30_000, outline = true, tagged = true }: HeadlessPrintOptions = {},
): Promise<HeadlessPrintResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeout);
  });
  let ready: PrintReadiness | null = null;
  try {
    const loaded = page.setContent(html, { waitUntil: 'load' }).then(() => true);
    if (await Promise.race([loaded, late]))
      ready = await Promise.race([page.evaluate(waitForPrintReadiness), late]);
  } finally {
    clearTimeout(timer);
  }
  if (!ready) return { ok: false, error: { kind: 'timeout' } };
  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true, outline, tagged });
  return { ok: true, value: { pdf, failedImages: ready.failed } };
}
