# Import

Bringing content in from elsewhere without the editor: documents of other formats read into stored documents (DOCE-FORMAT-1.1), content composed into a template's sections, a new document of a template, and part of a stored document taken out. Everything here runs on stored files, so a server imports `@flamboyantengineer/document-editor/import` beside `./model` with no DOM.

## DOCE-IMPORT-1 - Contract

### DOCE-IMPORT-1.1 - The import entry

`@flamboyantengineer/document-editor/import` shall export the readers (`readDocx`, `readMarkdown`), `composeDocumentFile`, `createDocumentFile`, `selectStoredContent`, `createImportWarnings` and `importWarningGroup`, with their types, and shall import in Node with no `document` or `window` global and define neither.

Implementation: `src/import/index.ts`, `package.json`
Verification: `src/import/import-entry.test.ts`

### DOCE-IMPORT-1.2 - Warnings

A reader shall give the stored document it read beside its warnings: what it left out or kept in another form, each an `ImportWarning` of `{ code, detail, count, group }`, one per kind (`ImportWarningCode`) and detail, such as a style's or a tag's name, counting how often it happened, in the order each first happened (`createImportWarnings`), with its kind's report group (DOCE-IMPORT-1.3). A document read by a reader has no template or element ids; `composeDocumentFile` gives it both (DOCE-IMPORT-3.2).

Implementation: `src/import/import-warnings.ts`
Verification: `src/import/import-warnings.test.ts`

### DOCE-IMPORT-1.3 - The import report

Each warning kind shall belong to one report group (`importWarningGroup`): `applied`, presentation the template gives in place of the document's own (`caption-numbered`, `title-applied`, `heading-numbering-applied`, `table-style-applied`); `skipped`, the document's presentation the template deliberately replaces (`contents-skipped`, `header-footer-skipped`, `section-layout-skipped`, `formatting-left-out`); and `not-imported`, content left out or simplified, which every other kind, a host's own included, belongs to, so a loss is never shown as a deliberate skip. `readDocx` shall also give `counts`, how many headings (the title apart), tables, images (figures included) and footnotes the document holds, and `title`, the text of its title paragraph, or null, which a host may make the new document's name.

Implementation: `src/import/import-warnings.ts`, `src/import/docx/docx-resolve.ts`
Verification: `src/import/import-warnings.test.ts`, `src/import/docx/read-docx-structure.test.ts`

## DOCE-IMPORT-2 - Word processing documents

The reader takes styles and numbering by the mapping the library's Word writer uses (DOCE-FORMAT-5), shared with it in `test/fixtures/docx/`, and by Word's built-in style names, so a document from either reads the same way.

### DOCE-IMPORT-2.1 - Reading the file

`readDocx(bytes, { template, imageSource, limits })` shall read a word processing document (`.docx`) with no DOM and no third-party converter: it shall inflate its zip archive with the platform's `DecompressionStream`, parse its XML parts with the library's own reader, and give `{ ok: true, file, warnings, comments, images, pages }`. Bytes that are not a zip archive, an archive without a main document part, a damaged archive, compressed data or XML part, an archive listing more files than `limits` allow, holding a file larger than they allow, or whose files read inflate to more bytes together than they allow, each part counted once since it is read once (`DEFAULT_ZIP_LIMITS`: 10,000 files, 64 MiB a file, 100 MiB in all), an XML part larger or nesting deeper than they allow, and a document read whose JSON is larger than they allow (`DEFAULT_DOCX_LIMITS`: 10 MiB an XML part, 256 levels, 10 MiB read), and a package the reader refuses (DOCE-IMPORT-2.14) shall give `{ ok: false, failure, message }`, with `failure` `unreadable`, `damaged`, `too-large` or `refused`, and never throw. An archive comment may contain the ZIP directory signature. Each part read shall match the directory’s uncompressed length and CRC-32, including stored files and deflated data that remains readable after corruption. The same XML limits shall apply to content types and all relationship parts. A part shall have one XML root. The main document shall have a WordprocessingML document root with one body, and Office XML names shall be recognized by their namespace regardless of the declared prefixes. The document read shall be counted as it is made (`createOutputBudget`): each run's content and each table cell's attributes when they are read, by the bytes they take as JSON, so that markup that multiplies as it is read, such as a cell spanning a thousand columns in each of many rows or a note cited many times, is refused as `too-large` once what it made passes the limit, before the rest is made; the document read as a whole shall be measured no further than the limit (`jsonBytesWithin`), so a part it holds many times, such as a header shared by many sections, costs no more to measure than the limit. The time a reading may take is the host's to limit, since `readDocx` is a pure function a host runs where it chooses.

Implementation: `src/import/docx/read-docx.ts`, `src/import/zip-read.ts`, `src/import/xml-read.ts`, `src/import/import-error.ts`, `src/import/docx/docx-package.ts`, `src/import/docx/docx-checks.ts`, `src/import/json-size.ts`
Verification: `src/import/docx/read-docx.test.ts`, `src/import/docx/read-docx-limits.test.ts`, `src/import/json-size.test.ts`

### DOCE-IMPORT-2.2 - Paragraphs and text

A paragraph shall be read by its style: `Heading1` to `Heading9`, or a style named `heading 1` to `heading 9`, or one setting an outline level from 0 to 8, as a heading at that level plus one, a level past six read as six with a `heading-level-clamped` warning, and a heading numbered by the document's numbering with a `heading-numbering-applied` warning, since the template numbers headings; `Title` as the title heading, with a `title-applied` warning, but as a plain paragraph in a table cell, in a list or without text; `ParagraphLevel2` to `ParagraphLevel6` as a paragraph at that level; `Custom_<key>` as a paragraph, or a heading at the paragraph's own outline level when it is 0 to 8 (9, Word's body text, or another value gives no heading), in custom style `<key>`, kept when no `template` is given or the template's `styles.custom` has the key, else left out with a `style-left-out` warning; consecutive `Quote` paragraphs as one quote; a `Code` paragraph as a code block, its line breaks as new lines; consecutive paragraphs in Word's `HTML Preformatted` style or in `Preformatted Text`, as other word processors write code one line to a paragraph, as one code block, one line each; an empty paragraph whose only border is the bottom one, or in a `Horizontal Line` style, as a rule; the names other word processors give the same styles as these: `Block Text`, `Quotations` and `Block Quotation` as quotes, `Text Body`, `Default Paragraph Style`, `Table Contents`, `Table Heading`, `Footnote`, `Endnote` and `Frame Contents` as plain paragraphs, and `Contents 1` to `Contents 10` and `Contents Heading` as a table of contents; a style based on another takes its role, a paragraph level below the first included; an empty paragraph whose only content is its section's properties, which the writer adds for an empty section or one ending in a table, as nothing; and any other style as a plain paragraph with a `style-left-out` warning naming it. Runs shall give bold, italic, underline, strikethrough, superscript, subscript and, in a monospace font, set on the run or through its character style and the styles that style is based on, or in the writer's `InlineCode` style, code; raised or lowered text (`w:position`) in a size of its own shall be superscript or subscript, as other word processors write them, and raised or lowered text at its own size shall be left out with a `formatting-left-out` warning `position`; a colour, highlight, other font, size or small capitals shall be left out with a `formatting-left-out` warning (`colour`, `highlight`, `font`, `size`, `small capitals`), as shall a paragraph's own alignment other than left (`alignment`) and, outside a list, its own indentation (`indentation`). All capitals (`w:caps`) shall show the run's text upper-case. Text (`w:t`) not marked `xml:space="preserve"` shall lose the white space at its edges, as Word shows it. Hidden text (`w:vanish`, `w:specVanish`) shall be left out with a `content-left-out` warning `hidden text`, the field characters in it still read so a field running through it keeps its result. A run in the Symbol or Wingdings font shall give the characters the font shows for its codes, Symbol's Greek letters, operators and arrows and the bullets, boxes and ticks of Wingdings, a code with no Unicode character left out with a `content-left-out` warning naming the font and code (such as `wingdings character F021`). A heading or title that shows nothing, no text but white space and no inline object, shall be a paragraph, so it takes no number. Direct run properties shall override a character style, including an explicit off value. A native hyperlink to a bookmark shall be a fragment link to the element id of the block the bookmark marks, the block given one (`newId`), with an explicit relationship taking precedence; a link to a bookmark no block holds shall keep its text without the link, with a `content-left-out` warning `bookmark link`, as nothing in the document would answer it. A link to an outside target, or a `HYPERLINK` field (written with field characters or as a simple field) to an address or, with `\l`, a bookmark, shall be a link mark, including when field delimiters and result text share one run; a link to an address the editor does not hold (`safeHref`, such as `javascript:`) its text alone, with a `content-left-out` warning `unsafe link`; a `REF` field a cross-reference (DOCE-IMPORT-2.11); a `SEQ` field's result a caption's number (DOCE-IMPORT-2.10); a symbol (`w:sym`) its character, in Symbol or Wingdings the character the font shows as for a run in those fonts, in another font the code's own, its private-use form (`F020` to `F0FF`) read as the code below it, or nothing for a code no character has; a line break, or a column break, which the stored format has no columns for, a line break; a page break a page break between the paragraph's parts; a paragraph's page-break-before toggle shall start a page only when enabled; a `PAGE` or `NUMPAGES` field the `page.current` or `page.total` variable; a run content control tagged `variable:<key>` that variable; another field its result as text with a `field-as-text` warning; an equation (`m:oMath`, or a display paragraph's `m:oMathPara`, its equations one per line in a `gathered` environment) math holding its LaTeX, a block of its own when it is the paragraph's display equation, read by the table of structures, symbols, n-ary operators, accents, delimiters and function names the Word writer shares (`src/model/format/docx/word-math.ts`): fractions (`\frac`, linear `a/b`, stacked without a bar), super- and subscripts before and after, radicals, n-ary operators with their limits, delimiters with their separators (`\left`…`\right`), accents, bars, lower and upper limits (`\lim_{…}`, `\underset`, `\overset`), braces, matrices, equation arrays, functions (`\sin`), boxes and phantoms, Greek letters and operators as commands, mathematical letters as plain letters, characters LaTeX reads as its own escaped, plain runs (`m:nor`) as `\text`, their characters LaTeX reads as its own escaped, upright or bold runs as `\mathrm` or `\mathbf`, double-struck, script, fraktur, sans-serif or monospace runs (`m:scr`) as `\mathbb`, `\mathcal`, `\mathfrak`, `\mathsf` or `\mathtt`, and an ampersand in an equation array's line as its alignment point; an equation holding a structure, operator, accent or delimiter the table does not know shall be its text, plain, not math, with an `equation-as-text` warning, so it is never drawn as a different equation.

Implementation: `src/import/docx/docx-styles.ts`, `src/import/docx/docx-paragraph.ts`, `src/import/docx/docx-inline.ts`, `src/import/docx/docx-fields.ts`, `src/import/docx/docx-blocks.ts`, `src/import/stored-inline.ts`, `src/import/docx/docx-math.ts`, `src/model/format/docx/word-math.ts`, `src/import/docx/docx-run-text.ts`, `src/import/docx/docx-symbols.ts`
Verification: `src/import/docx/read-docx.test.ts`, `src/import/docx/read-docx-structure.test.ts`, `src/import/docx/docx-math.test.ts`, `src/import/docx/read-docx-shapes.test.ts`

### DOCE-IMPORT-2.3 - Lists and numbering

A paragraph numbered by its own properties or its style shall be a list item: bulleted when its level's format is a bullet or none, numbered otherwise, nested by its level, a numbered list starting at its level's start or start override, or at 1 when that is not a whole number. Consecutive items of one numbering instance (`numId`) shall make one list, a change of kind or of numbering instance at a depth starting a new list there; the instances of an abstract numbering named `Bullets`, which the writer gives checklist items their box by, count as one. A numbering instance shall go on counting at each depth across the blocks between its items, as Word numbers them, so a numbered list that resumes after a paragraph starts at the number after its last item; an item restarts the counts of its instance's deeper levels. A paragraph's numbering instance shall be its own, else its style's, and its level its own, else its style's, else the level of its numbering whose paragraph style (`w:pStyle`) is the paragraph's; a first-level item in Word's built-in style `List Bullet <n>` or `List Number <n>` (2 to 9) shall sit at level n, nested in the item before it. A paragraph in Word's list paragraph style without numbering, right after a list item, shall be another paragraph of that item. A numbering instance’s own level format and start take precedence over its abstract level. An explicit start override takes precedence over both. Numbering from an abstract numbering named `Paragraphs` shall give the paragraph its level (`ilvl` + 1) instead; numbering from one named `Headings` shall be ignored, since the template numbers headings. A bulleted item whose text starts with a box, `☐`, `☑` or `☒`, and a space shall be a checklist item, clear for `☐` and ticked otherwise, without the box, a ticked item's paragraphs without the strikethrough the editor shows it with.

Implementation: `src/import/docx/docx-numbering.ts`, `src/import/docx/docx-blocks.ts`
Verification: `src/import/docx/read-docx.test.ts`, `src/import/docx/read-docx-shapes.test.ts`

### DOCE-IMPORT-2.4 - Tables

A table shall be read with its grid's column widths in pixels as each cell's `colwidth`, a cell spanning grid columns as its `colspan`, at most the columns the grid has left and at most 1000, cells merged down as the first cell's `rowspan`, at most 1000, a row with no cell of its own (every cell merged down from above) left out, the cells above spanning one row less, header rows (an enabled `tblHeader`) as header cells, their text without bold since the template's table style sets their weight, a cell's bottom or top vertical alignment and its shading colour, and the blocks in each cell, tables included; rows and cells wrapped in content controls (`w:sdt`) or custom markup (`w:customXml`), as Word writes repeating sections and form fields, shall be read as the table's own. A nested table’s own header cells determine where header weight applies. Each table shall add a `table-style-applied` warning; a table with no cell, such as one with no rows or only empty ones, shall be left out with a `content-left-out` warning `empty table`.

Implementation: `src/import/docx/docx-tables.ts`, `src/import/docx/docx-blocks.ts`
Verification: `src/import/docx/read-docx.test.ts`, `src/import/docx/read-docx-structure.test.ts`, `src/import/docx/read-docx-shapes.test.ts`

### DOCE-IMPORT-2.5 - Sections, headers and footers

Each section of the document shall be a stored section: its default header and footer, or the previous section's when it sets none, as its `header` and `footer` content, and its template section name from the writer's `sections` document variable when the document has one. Each section's own header and footer shall add a `header-footer-skipped` warning naming it, and each section setting a page a `section-layout-skipped` warning, since a composed document takes the template's (DOCE-IMPORT-3.2). `pages` shall give each section's page, in order: its named page size when one fits within a few pixels, its orientation, and its width, height and margins in points, including fractional points.

Implementation: `src/import/docx/docx-sections.ts`, `src/import/docx/read-docx.ts`
Verification: `src/import/docx/read-docx.test.ts`, `src/import/docx/read-docx-structure.test.ts`

### DOCE-IMPORT-2.6 - Footnotes

A footnote or endnote reference shall be a footnote where it is cited, holding its note's text, its paragraphs joined by line breaks.

Implementation: `src/import/docx/read-docx.ts`, `src/import/docx/docx-inline.ts`
Verification: `src/import/docx/read-docx.test.ts`

### DOCE-IMPORT-2.7 - Comments and tracked changes

By default (`review: 'accept'`) the reader shall accept the review history: a tracked insertion or text moved there shall be plain text, a tracked deletion or text moved away left out, and comments left out, `comments` empty, each with a `review-left-out` warning (`tracked change`, `comment`); a paragraph whose mark is deleted shall join the paragraph after it, its content first, under the next paragraph's properties, as Word shows the change accepted, so a paragraph deleted whole leaves nothing (a paragraph ending a section or followed by no paragraph stays); a table row deleted by a tracked change shall be left out; and formatting changes (`w:rPrChange`, `w:pPrChange`, `w:tblPrChange`, `w:trPrChange`, `w:tcPrChange`) taken as the formatting is now, each also a `tracked change`. With `review: 'keep'`, the text in a comment's range, across paragraphs, shall take a comment mark naming its thread, `comment-<id>` after the thread's opening comment's entry id, which is fresh (`newId`), so that the threads of two documents read never share an id, with `state: 'resolved'` when that comment is done. `comments` shall give the threads (`CommentThread`): each opening comment with its replies, linked through the extended comments part, with the opening entry first regardless of package order and replies oldest first across the full parent chain, each entry with its id, author name, text and date, and the text its marks cover as the thread's `quote`. The review marks shall also cover a run's line breaks and footnote or endnote references. A tracked insertion or deletion, and text moved there or moved away, shall be an insertion or deletion mark: a suggestion of its own, its `id` fresh (`newId`, eight random hexadecimal digits by default) and shared by the parts of one change, its `author` the change's author, so that the editor lists it and accepts or rejects it as its own suggestions. What the stored format has no suggestion for shall be applied as accepted with one `review-change-applied` warning per change of its kind: a paragraph mark's change (`paragraph mark`), a deleted mark joining its paragraphs as above, and a formatting change (`formatting`); an inserted or deleted table row (`table row`) shall stay, its cells' text and inline objects taking the row's change as an insertion or deletion suggestion.

Implementation: `src/import/docx/docx-comments.ts`, `src/import/docx/docx-inline.ts`, `src/import/docx/docx-review.ts`
Verification: `src/import/docx/read-docx.test.ts`, `src/import/docx/read-docx-structure.test.ts`, `src/import/docx/read-docx-shapes.test.ts`

### DOCE-IMPORT-2.8 - Images and what is left out

An embedded PNG, JPEG, GIF, BMP, WebP or SVG picture shall be an image with its alternative text and size in pixels, or a figure when it is alone in its paragraph, its `src` the one `imageSource` gives, or a `data:` URL. Alternative text shall come from the drawing’s description or title, then the picture’s description or title, or a legacy VML shape’s alternative text. Its size shall be its drawing's extent, else a legacy VML picture's shape style (in px, pt, in, cm, mm, pc or EMU), else its image's natural size (`imageSizeOf`, DOCE-SCHEMA-3.14); a picture none of them sizes, such as an SVG that states no size with a zero extent, shall be left out with an `image-left-out` warning naming its path and `(no size)`, as an image without a size has no place in a document; `images` shall give each embedded picture's path, media type and bytes once. A picture in another format or a linked one shall be left out with an `image-left-out` warning; a chart, diagram, shape, text box, embedded object or embedded document with a `content-left-out` warning naming it, a text box keeping its text, its paragraphs parted by line breaks, an embedded object its preview picture, and alternative content its fallback picture when its first choice shows none, else a placeholder `[<kind>]` where it was, such as `[chart]`. A floating picture shall be read where it is anchored, as an inline one. A picture wider than the text width of its section's page (the page width less its side margins, 6.5 in when the section sets no page) shall be made that wide, its proportions kept, with a `formatting-left-out` warning `picture size`. A picture whose relationship the part does not hold shall be left out with an `image-left-out` warning `missing picture`, and a paragraph that held only pictures, objects or shapes all left out shall go with them. Block-level alternative content (`mc:AlternateContent`) shall give its first choice's blocks, or its fallback's when the choice gives none. Ruby shall give its base text, its annotation left out with a `content-left-out` warning `ruby text`. Any other element the reader does not read, at block, paragraph or run level, that holds text shall be left out with a `content-left-out` warning naming the element, such as `w:unknownWrapper`, so no text is lost without a warning.

Implementation: `src/import/docx/docx-drawing.ts`, `src/import/docx/docx-package.ts`, `src/import/docx/docx-inline.ts`, `src/import/docx/docx-blocks.ts`, `src/model/schema/image-size.ts`, `src/utils/base64.ts`
Verification: `src/import/docx/read-docx.test.ts`, `src/import/docx/read-docx-structure.test.ts`, `src/import/docx/read-docx-shapes.test.ts`, `src/utils/base64.test.ts`

### DOCE-IMPORT-2.9 - Documents the editor reads

Every document the reader gives shall read with `readDocumentFile` under the default policy, with no problem, and compose into a template with `composeDocumentFile`, whatever shape the file had. As its last step the reader shall fit each section's content and its header and footer to the content rules of the default document schema (`fitStoredBlocks`), node by node: a node its parent does not allow, an empty text and a node of a kind the schema does not store shall be left out, with a `content-left-out` warning `misplaced <kind>`; a mark its parent does not allow, such as a format on code, taken off; a node missing the first child its kind needs, such as a list item that starts with a table, given an empty one; a table cell left empty given an empty paragraph, so its table keeps its shape; and any other node left with nothing its kind needs, such as a quote or a list with nothing in it, left out with a `content-left-out` warning `empty <kind>`.

Implementation: `src/import/docx/read-docx.ts`, `src/import/stored-schema-fit.ts`
Verification: `src/import/docx/read-docx.test.ts`, `src/import/stored-schema-fit.test.ts`, `src/import/docx/read-docx-shapes.test.ts`

### DOCE-IMPORT-2.10 - Captions

A paragraph in Word's caption style, or one based on it, a paragraph holding a `SEQ` field and, unless `textCaptions` is false, a plain paragraph whose text starts with `Figure`, `Fig.` or `Table`, a number such as `2`, `2.1` or `A-1`, and a separator (`.`, `:` or a dash) followed by a space, shall be the caption of the figure, table or code block beside it: a table's caption looks for a table below it first, then above; a figure's and a code block's above first, then below; a caption whose label says nothing a figure or code block above it or a table or code block below it, then the other side; each past up to two empty paragraphs, which stay. A block that already has a caption keeps it. The caption shall lose its label and number, up to the `SEQ` field's result or the writer's caption label runs (`CaptionLabel`, `TableCaptionLabel`, `CodeCaptionLabel`), and the separator after them, keeping a figure's or a table's formats, links, footnotes and comments, since the template numbers captions, and its paragraph shall go, with a `caption-numbered` warning. A caption with nothing to caption shall stay a paragraph, its label and number kept, with a `caption-left-out` warning when the caption style or a `SEQ` field made it one; a plain paragraph that only looked like one stays as it was. Text such as `Table 2 shows` is no caption.

Implementation: `src/import/docx/docx-paragraph.ts`, `src/import/docx/docx-caption-content.ts`, `src/import/docx/docx-captions.ts`, `src/import/docx/docx-fields.ts`
Verification: `src/import/docx/read-docx-structure.test.ts`, `src/import/docx/read-docx.test.ts`

### DOCE-IMPORT-2.11 - Cross-references

A `REF` field naming a bookmark in a heading, a figure's, table's or code block's caption, the figure, table or code block itself or display math shall be a cross-reference to that block (`internal-heading`, `internal-figure`, `internal-table`, `internal-codeblock`, `internal-equation`), holding the field's result as its text, the block given an element id (`newId`) so the reference can name it. A `REF` field naming any other bookmark, or none, shall keep its result as text with a `field-as-text` warning.

Implementation: `src/import/docx/docx-fields.ts`, `src/import/docx/docx-resolve.ts`
Verification: `src/import/docx/read-docx-structure.test.ts`

### DOCE-IMPORT-2.12 - Typed heading numbers

A heading other than the title shall lose a number typed at its start, since the template numbers headings: a decimal or appendix hierarchy (`1.2.3`, `1.2.`, `A.1`, `B.2.3`), a number, Roman numeral or letter followed by `.` or `)` (`4.`, `IV.`, `B)`), or a bare number before a tab, each followed by white space, which goes with it, even when the number runs across runs of different formatting; the rest of its text and marks shall stay. A bare number before a space shall go only where every heading of its level under one parent heading starts with one, they count up from 1, and there are two of them or a subheading of the first continues its number, as in `1 Scope`, `1.1 Details`, `2 Conclusion`, so `2024 Results`, `100 Hour Inspection`, `3D models` or `F-16 Upgrades` stay as they are. Each removal shall add a `heading-number-removed` warning. Numbers in paragraphs and lists stay.

Implementation: `src/import/docx/docx-heading-numbers.ts`
Verification: `src/import/docx/read-docx-structure.test.ts`

### DOCE-IMPORT-2.13 - Tables of contents

A table of contents shall be left out, with a `contents-skipped` warning for each: the paragraphs of a `TOC` field, written with field characters across paragraphs or as a simple field, its nested fields and results included; a content control Word made as a table of contents; and paragraphs in a `toc 1` to `toc 9`, `TOC Heading` or `table of figures` style or one based on them. A paragraph or heading reading only `Contents` or `Table of contents` right before one, and paragraphs right before or after one telling the reader to update or replace it, shall go with it; other text about tables of contents stays.

Implementation: `src/import/docx/docx-fields.ts`, `src/import/docx/docx-styles.ts`, `src/import/docx/docx-captions.ts`
Verification: `src/import/docx/read-docx-structure.test.ts`

### DOCE-IMPORT-2.14 - Packages the reader refuses

The reader shall refuse (`refused`) a package with macros: a part named `vbaProject` or `vbaData`, a content type (`[Content_Types].xml` default or override) that is macro-enabled or VBA, or a relationship of a VBA type, whatever its file is called; a main document, styles, numbering, footnotes, endnotes or comments part that is not at its standard place (`word/document.xml`, `word/styles.xml` and so on); and an XML part declaring a document type, which could declare entities or name outside files. It shall never read a part outside the archive, an outside relationship target being only a link's address.

Implementation: `src/import/docx/docx-checks.ts`, `src/import/xml-read.ts`, `src/import/docx/docx-package.ts`
Verification: `src/import/docx/read-docx-limits.test.ts`, `src/import/xml-read.test.ts`

### DOCE-IMPORT-2.15 - Appendices

With `appendixSection`, the reader shall put the document's appendices in sections of that name: from the first heading in a style whose name, or a name of a style it is based on, holds `appendix` or `annex`, else from the first level-1 heading whose text starts with `Appendix` or `Annex` and a letter or number, to the end, the heading's text kept whole; the page breaks and empty paragraphs right before it shall be left out, and `pages` shall give the split section's page for both parts. Without it the appendices stay where they are.

Implementation: `src/import/docx/docx-appendix.ts`, `src/import/docx/docx-paragraph.ts`
Verification: `src/import/docx/read-docx-structure.test.ts`

## DOCE-IMPORT-3 - Composing documents

### DOCE-IMPORT-3.1 - New document from a template

`createDocumentFile({ template, revision, newId, author, schema, contentsTokens })` shall give a stored document pinned to the template at `revision` (DOCE-TEMPLATES-11.1), with the template's required sections in order, each holding a copy of its template section's `content`: a locked section (`editable: false`) shall be stored locked with the template's content, and every element, a locked section's too, shall get a fresh id from `newId`, attributed to `author` (`assignStoredIds`), so comments and links can hold on to the template's fixed content. With `schema`, the template's content shall be read as `readTemplateContent` reads it (DOCE-TEMPLATES-8.1), its `{{key}}` tokens live variables and its list tokens lists of contents, with `contentsTokens` in place of the default list tokens; without one it is copied as it is, but for each top-level paragraph that is only a list token, which becomes a list of contents of its kind (`storedContentsTokens`). A template without sections shall give one empty section with no name. A section's starting content keeps its footnotes, including their formatted text and live template variables.

Implementation: `src/model/templates/template-sections.ts`
Verification: `src/model/templates/template-sections.test.ts`, `src/model/templates/template-compose.test.ts`

### DOCE-IMPORT-3.2 - Composing into template sections

`composeDocumentFile(content, { template, section, revision, newId, author })` shall make a document of the template, as `createDocumentFile` does, from content brought in from elsewhere, a stored document or plain stored content. A section of the content whose `name` is one of the template's editable sections shall fill that section, adding it in template order when it is not required; the rest of the content, in order, shall fill the editable section named `section`, or else the first editable section the document has, among the template's required sections and those the content names, replacing its starting content; when the document has none, the template's first editable section shall be added, in template order, to take it. A section the template locks shall keep the template's content. The content's own section settings, such as its header and footer, shall be left out, since the template's apply. Each element without a valid, unique id shall get one. Naming a `section` the template has no editable section for shall throw. Incoming runs of blocks retain their order regardless of size, including repeated source sections mapped to one destination.

Implementation: `src/model/templates/template-sections.ts`
Verification: `src/model/templates/template-sections.test.ts`

### DOCE-IMPORT-3.3 - Fitted table widths

When it composes a document, each table, at any depth, whose column widths are all set and add up to more than its section's pages' content width (the section's page size, orientation and margins over the template's) shall have every column shrunk in proportion to fit it (`fitStoredTables`, `scaleColumns`), whole pixels, never below the narrowest a column may be (`DEFAULT_TABLE_CELL_MIN_WIDTH`), a column already narrower keeping its width; each cell shall take the widths of the columns it spans, counted from the column it starts in, past the columns cells spanning rows from above cover. A captioned table keeps its caption when it is fitted. When the section has no fixed content width, its imported column widths shall be preserved. A table that fits, or one with a width unset, shall be left as it is. With `tables: 'fill'`, each table directly in the section’s content whose widths are all set shall instead fill that width exactly, its columns in proportion to their widths, whole pixels summing to it, the pixels rounding leaves going to the columns that lost most after reserving the minimum widths (`fillColumns`), narrower tables widening too. A table nested under any other block, including a quote or a layout column, shall only shrink. `tableInset` pixels shall be kept clear of the width either way, such as for the page's and table's borders.

Implementation: `src/model/layout/column-widths.ts`, `src/model/layout/stored-table-widths.ts`, `src/model/templates/template-sections.ts`
Verification: `src/model/layout/column-widths.test.ts`, `src/model/layout/stored-table-widths.test.ts`, `src/model/templates/template-sections.test.ts`, `src/model/templates/template-compose.test.ts`

### DOCE-IMPORT-3.4 - Part of a stored document

`selectStoredContent(file, target)` shall give a copy of part of a stored document: with `{ section }`, the content of the first section whose `id` or `name` it is; with `{ heading }`, the heading with that element id, in any section, and the blocks after it up to the next heading at its level or above (a heading without a level is at level 1). It shall give null when there is no such section or heading.

Implementation: `src/import/select-content.ts`
Verification: `src/import/select-content.test.ts`

### DOCE-IMPORT-3.5 - A title already shown

When a section of the composed document other than the one the content fills shows the document's title, through a title heading or a variable or `{{key}}` token of one of `titleVariables`, the content's own title heading shall be left out, and when it leads the content, past empty paragraphs and page breaks, those and the empty paragraphs and page breaks after it up to the first other block too, so no empty title page is left.

The same title rule applies to content whose section name matches the destination. A title token may have whitespace inside its braces. Code source that shows the literal token does not supply the document title.

Implementation: `src/model/templates/template-sections.ts`
Verification: `src/model/templates/template-compose.test.ts`

### DOCE-IMPORT-3.6 - Appendices

`findAppendixSection(template, target)` shall give the name of the template's editable section named or labelled `Appendix`, in any case, unless it is `target` (the first editable section by default); null for none. Content composed with sections of that name fills it, created in template order (DOCE-IMPORT-3.2), its tables fitted to its own pages.

Implementation: `src/model/templates/template-sections.ts`
Verification: `src/model/templates/template-compose.test.ts`

## DOCE-IMPORT-4 - Markdown

### DOCE-IMPORT-4.1 - Reading Markdown

`readMarkdown(markdown, options)` shall give `{ file, warnings }`: a stored document of one section read from CommonMark with GitHub's tables, strikethrough (two tildes), footnotes and task list items, as markdown-it and markdown-it-footnote parse it, with the library's own rules for math and variables. It shall read ATX and setext headings, paragraphs, quotes, bulleted and numbered lists, nested and with their start number, items of several blocks, task list items (`- [ ] `, `- [x] `) as checklist items, fenced code with its language, indented code, `$$` display math, rules, and tables with their header row and column alignment; inline, it shall read strong, emphasis, strikethrough and code, the HTML tags for underline, superscript, subscript, strikethrough, emphasis, strong, code and line breaks, inline links with their title, reference links, autolinks, images, `$` inline math, `{{key}}` variables, escapes and hard line breaks, with marks in the schema's order and adjacent text with the same marks joined. A footnote reference shall become a footnote with its definition's text where it is cited. An image shall take its natural size from the bytes of a data address (`dataImageSize`, DOCE-SCHEMA-3.14), else from the host's `options.imageSize(src)`, such as its asset adapter knows it (`readMarkdown(markdown, options)`), in whole pixels, a side under one pixel once rounded being no size (`wholeSize`); an image neither sizes shall be left out with an `image-left-out` warning naming its address (or `inline image` for a data address) and `(no size)`. An image description shall retain the label’s plain text with Markdown escapes, entities and formatting read. A paragraph holding only an image shall be a figure; an all-italic paragraph right before a table or right after a figure or a fenced code block that has none shall be its caption, as the writer places them. Front matter shall be left out.

Link and footnote definitions shall be visible throughout the document, including those inside quotes and list items. The first definition of each kind and label shall win. A quote or list item emptied by the reader shall contain an empty paragraph. A short table body row shall be filled with empty cells using the header width and column alignment.

Implementation: `src/model/format/markdown-read.ts`, `src/model/format/markdown-read-blocks.ts`, `src/model/format/markdown-read-inline.ts`, `src/model/format/markdown-read-math.ts`, `src/model/format/markdown-read-variables.ts`
Verification: `src/model/format/markdown-read.test.ts`

### DOCE-IMPORT-4.2 - Markdown left out

An HTML block and an HTML tag the reader does not read shall be left out, the tag keeping its text, each with a `content-left-out` warning naming it. Warnings shall follow their source order across blocks and inline tags (DOCE-IMPORT-1.3). A cited footnote definition shall report each source warning once at its position, however many references cite the definition. Unused footnote definitions shall add no warnings.

Implementation: `src/model/format/markdown-read.ts`, `src/model/format/markdown-read-inline.ts`, `src/model/format/markdown-read-blocks.ts`, `src/model/format/markdown-read-depth.ts`, `src/model/format/markdown-read-warnings.ts`
Verification: `src/model/format/markdown-read.test.ts`

### DOCE-IMPORT-4.3 - Reading back the writer

A paragraph whose text is all in italics, after a figure or a captionless code block or before a table as the writer places a caption, shall be that object's caption, its italics taken off and its other formats and footnotes kept. Markdown that `writeMarkdown` (DOCE-FORMAT-4.1) wrote for a document of the regression set shall read into a document that `readDocumentFile` reads and that `writeMarkdown` writes as the same Markdown, apart from spaces at line ends, except where the writer itself drops content, which shall then write the same Markdown a second time.

Implementation: `src/model/format/markdown-read.ts`, `src/model/format/markdown-read-captions.ts`
Verification: `src/model/format/markdown-read.test.ts`, `src/model/format/markdown-round-trip.test.ts`

### DOCE-IMPORT-4.4 - Markdown edge cases

Blocks and inlines shall be read as CommonMark reads them: a code fence is closed only by a run of its own character at least as long, a line in fenced code is never a link or footnote definition, even inside a list item or quote, and a definition cannot interrupt a paragraph. `$$` display math is fenced on lines of its own, closed by a line of `$$` or the end of the block it is in: text after the opening signs is the block's label, left out with a `content-left-out` warning for `math label`. A task list box in a numbered item shall stay text. Inline math shall be read as Pandoc reads it: no space just inside either dollar sign and no digit right after the closing one. The first unescaped dollar sign after the opening shall meet the closing rules, so prices and prose such as `Prices $5-$10. Formula ` stay text ahead of a separate formula. A dollar sign a backslash escapes shall not close the math and shall stay in its source, and Markdown between the signs is not read. A `{{key}}` whose first brace a backslash escapes shall stay text. A link's address shall run to the parenthesis that closes the link, holding balanced parentheses and escaped ones, or be given in angle brackets, its escapes read. A tag named after an object property, such as `<constructor>`, shall be a tag the reader does not know (DOCE-IMPORT-4.2). Quotes, lists and formats nested deeper than 32 levels (`MAX_MARKDOWN_DEPTH`) shall give their content to the level above, with a `content-left-out` warning for `nesting`, whatever the depth. Reading shall take time in proportion to the text, unclosed emphasis, links, inline math, tags and variables, emphasis runs and wide tables included: an unclosed dollar sign is looked for once. A paragraph can contain more inline runs than a JavaScript function call accepts as arguments.

Implementation: `src/model/format/markdown-read.ts`, `src/model/format/markdown-read-math.ts`, `src/model/format/markdown-read-variables.ts`, `src/model/format/markdown-read-depth.ts`, `src/model/format/markdown-read-blocks.ts`
Verification: `src/model/format/markdown-read-edges.test.ts`, `src/model/format/markdown-round-trip.test.ts`
