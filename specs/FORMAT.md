# Stored Formats

The library stores documents and templates in formats of its own, as JSON a host keeps in its storage through the host adapters (DOCE-HOST-1.3). The formats hold content and settings only: no pages, no split parts and no rendered text, so a server reads them without the editor and the editor's own structure can change without changing what is stored. Each stored file carries `formatVersion`, the library's format number, which changes only when the format does; it is distinct from the host's revision of a saved state. Until the owner's switch to the library the formats change without upgrades; from the switch on, they freeze and change only by a version step (DOCE-FORMAT-8).

## DOCE-FORMAT-1 - Documents

### DOCE-FORMAT-1.1 - Stored document

`isDocumentFile(value)` shall tell whether a parsed value is a stored document of the current version, its settings of their kinds and its content stored nodes all the way down, and a host shall check what it reads from storage with it before it trusts it as one; `readDocumentFile` shall read any parsed value (DOCE-FORMAT-1.4). A stored document (`DocumentFile`) shall hold `formatVersion` 1, the `template` it uses, pinned at a revision (DOCE-TEMPLATES-11.1), and its `sections` in order. A section shall hold the template section it is, by `name` (none for content outside the template's sections), its own settings (DOCE-FORMAT-1.6) and its `content`. Each node shall be `{ type, attrs?, content?, text?, marks? }` with the stored names `STORED_NODE_TYPES` and `STORED_MARK_TYPES` give, and a host's own types under their schema names; an attribute at its default shall be left out. A node of any type shall store the marks it carries as `marks`, a text's and those of any other node alike, such as a mention or a footnote marker a suggestion deletes, so they are read back. Every element shall store its identity and authorship as `id`, `author` and `aiSession`. A footnote shall be stored where it is cited, with its text; math shall store its `source`; a figure and an image shall store their `width` and `height` in pixels, which every one has (DOCE-SCHEMA-3.14), so a figure whose image cannot be read still has its size; a list item shall store `checked` (`true` or `false`) only for a checklist item, and a list item without it shall read as a plain item (DOCE-SCHEMA-3.12); a reference's recorded citation data shall be an object. A table, a figure and a code block shall store their caption as their first child, `{ type: 'caption', attrs?, content? }`: an element, with its id, holding the caption's inline content as a paragraph holds it. The writer always writes it, with no content when the caption has no text; a table, figure or code block stored without one reads with an empty caption. A table or a code block suggested whole stores its suggestion on the table or code block (`suggestionKind`, `suggestionId`, and for an insertion its writer as its `author`), which the editor holds on its `table_figure` or `code_figure`. A paragraph or heading after a suggested paragraph break stores the break as `suggestionBreak`, `{ change, id, author }`, `change` being `insert` for a break added and `delete` for one taken away (DOCE-SUGGESTIONS-1.4). A caption stored as a plain string in a `caption` attribute of the table or figure, with its id in `captionId`, the earlier form, is not read on purpose: those are attributes the schema does not know (DOCE-FORMAT-1.4), and a stored document in that form is converted before it is read. A code block's text follows its caption. `writeDocumentFile` and `readDocumentFile` shall write and read the format, and a document read and written again shall be unchanged: an empty section, read with one empty paragraph, shall be written empty again. `writeDocumentFile` shall copy the template pin so a host that edits the stored file cannot change the session's pin. Reading and writing shall detach nested JSON attributes such as column widths and embed snapshots, so changes to a stored file cannot mutate an editor document. Such a copy (`cloneJson`) shall be exactly what writing the value as JSON and reading it back gives, made of plain objects and arrays: a stored `"__proto__"` key stays an own key and never sets a prototype, a value with `toJSON` is copied as what it gives, a non-finite number becomes `null`, and `undefined`, functions and symbols are left out of objects and become `null` in arrays, as does an array's hole.

Implementation: `src/model/format/document-format.ts`, `src/model/format/document-file-shape.ts`, `src/model/format/document-format-write.ts`, `src/model/format/document-format-convert.ts`, `src/model/format/document-format-nodes.ts`, `src/model/format/stored-holder-suggestion.ts`, `src/model/clone-json.ts`
Verification: `src/model/format/document-format.test.ts`, `src/model/clone-json.test.ts`, `test/fixtures/documents/regression-set.test.ts`, `src/session/version-snapshot.test.ts`, `src/engine/suggested-tables.test.ts`, `src/engine/suggested-whole-blocks.test.ts`

### DOCE-FORMAT-1.2 - Read for the editor

`readDocumentFile(file, schema, options)` shall give `{ doc, problems }`: the editor's document, each section on one page, with an empty header and footer, its blocks in the page content (an empty paragraph when it has none) and its footnotes' text in the page's footnote area, for the editor to lay out. The editor keeps a footnote's marker and text together by its id, so a footnote stored without an `id`, as an import composes one, or with one an earlier footnote holds, shall be read with an id no other stored footnote holds: the first free one of the element id form (DOCE-EDITING-1.1), counting up from `00000001`, so a file reads the same each time; it is written back with that id. Overlapping marks of one type shall be read in canonical order (`orderDocumentMarks`, DOCE-SCHEMA-5.1), whatever order they are stored in, so a document read from storage equals the same document built by editing. `readStoredContent(content, schema)` shall read stored content outside a section, such as a template region's, the same way.

Implementation: `src/model/format/document-format-convert.ts`
Verification: `src/model/format/document-format.test.ts`, `src/model/format/document-format-convert.test.ts`, `src/session/version-snapshot.test.ts`

### DOCE-FORMAT-1.3 - Content only

`writeDocumentFile(doc, { template, fragmentRules })` shall store each block split across pages as one whole block (DOCE-PAGINATION-1). When repeated pages carry copies of one footnote entry, saving shall use the first entry, as joining the pages does. It shall leave out pages, page headers and footers, a section's generated styles and copies of its template regions, the part an element is of a split one, the nodes that hold a table or a code block and its caption in the editor (`table_figure`, `code_figure`, each stored as the object with its caption first), the caption a later part of a split table or code block repeats, continued markers, the projected code gutter digit count, the entry range a table of contents' part shows, rendered text such as a variable's value, and other layout state.

Implementation: `src/model/format/document-format.ts`, `src/model/format/document-format-write.ts`
Verification: `src/model/format/document-format.test.ts`

### DOCE-FORMAT-1.4 - Unreadable documents

A value that is not a stored document of the current version (`isDocumentFile`, DOCE-FORMAT-1.1) is not read at all. A stored document that holds a node, mark or attribute the schema does not know, an attribute value not of the kind its type takes (its `validate`, such as a cell's span, DOCE-SCHEMA-3.5), content its type does not allow, a mark that another mark of its node excludes, a suggestion that names no writer or has no id (a suggestion mark without its `author`, or without both its own `id` and its `thread`; a block suggested whole without its `suggestionId`, or an insertion without its `author`; `isAttributedSuggestionMark`, `isAttributedBlockSuggestion`, the rule a room's write guard holds every change to, DOCE-COLLAB-7.2), or a key the format does not know at its top level (beside `formatVersion`, `template`, `language`, `values` and `sections`) or in a section (beside `id`, `name`, `editable`, `header`, `footer` and `content`), shall not be read under the default policy (`unknown: 'throw'`): `readDocumentFile` shall throw a `DocumentFormatError` (`isDocumentFormatError`) whose `path` names the first problem, such as `sections[0].content[2]`. So shall a part of the wrong shape: a section that is no record, a section or document setting of the wrong kind (`sections[0].header`, `template`, `values`), content that is no list, a node that is no record naming its type. `readDocumentFile` shall take any parsed value and throw nothing but a `DocumentFormatError`, under every policy: a value that is no record holding a list of `sections` throws one (`path` `document` or `sections`) whatever the policy, as does a document with no section it can read.

Implementation: `src/model/format/document-format-convert.ts`, `src/model/format/document-format-nodes.ts`, `src/model/format/document-format-read-context.ts`, `src/model/suggestion-identity.ts`
Verification: `src/model/format/document-format.test.ts`, `src/model/format/document-format-convert.test.ts`, `src/model/format/document-format-damaged.test.ts`, `src/model/format/suggestion-identity-read.test.ts`

### DOCE-FORMAT-1.5 - Lenient reading

With `unknown: 'drop'`, `readDocumentFile` shall leave out each node it cannot read, with its content, each mark and attribute the schema does not know, each top-level key and section setting the format does not know (under `keep` too), each attribute value not of the kind its type takes, so the attribute takes its default, each node left without an attribute its type requires, such as an image or a figure without its width and height (DOCE-SCHEMA-3.14), named as `<type> has no <attribute>` when the stored node lacks it, each mark left without an attribute it needs, and each child or mark its parent does not allow, filling a parent that then needs content, and list each in `problems` as `{ path, message, kept: false }`. Each part of the wrong shape (DOCE-FORMAT-1.4) shall be left out and listed the same way under both lenient policies: a section that is no record, a section setting or a document setting (`template`, `language`, `direction`, `values`) of the wrong kind, which then takes its default, and a child that is no record naming its type. With `unknown: 'keep'`, it shall do the same, except that a node the schema does not know, or one whose content or marks its type does not allow, shall be kept whole as a kept block or inline node (`kept_block`, `kept_inline`), shown as an empty placeholder that cannot be edited and written back by `writeDocumentFile` exactly as it was stored, and listed with `kept: true`; the placeholder carries its stored node (`data-kept-node`, as JSON), so a copy, a cut and paste within the editor and an HTML round trip (`writeHtml`, `readHtml`) keep it, while a paste leaves out a placeholder the editor did not copy (DOCE-EDITING-5.2), and a placeholder whose JSON is not a stored node is left out; a node whose own shape is no stored node's (`isStoredNode`: content or marks that are no list, attributes that are no record, a child without a type) is left out under `keep` too, listed with `kept: false`, so that whatever a lenient read gives is written back as a stored document `isDocumentFile` accepts; a block a section does not allow, such as a lone list item, is left out. A mark that another mark of its node excludes, such as a second mark of a type that excludes itself, shall be left out and listed under either lenient policy, keeping the first in canonical order (DOCE-SCHEMA-5.1), so the rest of the document is read. A suggestion that names no writer or has no id (DOCE-FORMAT-1.4) shall be left out under `drop`, its text kept as plain text and a block suggested whole kept as an ordinary block, and listed with `kept: false`; under `keep` it shall be kept as stored and listed with `kept: true`, so a host's stored-file tools can still credit its thread's writer (`threadAuthor`, DOCE-SUGGESTIONS-2.5), while a room refuses to hold it (DOCE-COLLAB-6.2). A footnote's text is inline content: a node it does not know is kept in the text, and a footnote whose text cannot be read is kept whole, never read as a marker without its text. Under either policy a file that is not an object, has another `formatVersion` or has no `sections` list shall still throw. A figure with extra children follows the same read policy as any other node. Problems in a captioned object name the child's index in the stored file, including its caption. Kept nodes are never stored by their own names.

Implementation: `src/model/format/document-format-convert.ts`, `src/model/format/document-format-nodes.ts`, `src/model/format/document-format-write.ts`, `src/model/schema/kept-nodes.ts`, `src/model/format/stored-footnote-ids.ts`
Verification: `src/model/format/document-format-convert.test.ts`, `src/model/format/document-format-damaged.test.ts`, `src/model/format/suggestion-identity-read.test.ts`

When a containing node is dropped or kept whole as a placeholder, the footnotes it cited do not appear in the section's footnote area. A kept placeholder still writes its footnotes back as part of the original node. An absent or unsupported `formatVersion` is reported at `formatVersion` under every policy. A template pin shall have a string id and accepts a string or null revision, or no revision.

Math stores plain text in its source attribute. An incompatible source or child content follows the selected read policy, with a keep read preserving the original object.

### DOCE-FORMAT-1.6 - Section settings

A stored section shall keep its own `id`, `editable: false` when a writer may not edit its content, and its own page `header` and `footer`, each a region (`RegionSettings`: its content, height, spacing and `inherit`) over its template section's, as `resolveSectionRegion` reads it. `readDocumentFile` shall put them on the section (`dataId`, `editable`, `pageHeader`, `pageFooter`) and `writeDocumentFile` write them back, each left out when unset. A setting of the wrong kind makes the value no stored document (`isDocumentFile` is false): `readDocumentFile` throws for it under the default policy and leaves it out, listed, under a lenient one (DOCE-FORMAT-1.5), so a region the Word or Markdown writer could not write never reaches them. A section region may explicitly inherit its content with `content: null` and keep its other overrides when saved.

Implementation: `src/model/format/document-format.ts`, `src/model/format/document-format-convert.ts`, `src/model/format/document-format-write.ts`, `src/model/schema/page-nodes.ts`
Verification: `src/model/format/document-format.test.ts`

### DOCE-FORMAT-1.7 - Language, direction and variable texts

A stored document shall keep, beside its sections, the language its text is laid out in (`language`, a language tag, written in canonical form; its template's when none, DOCE-PAGINATION-9.16), the direction its text runs in (`direction`, `ltr` or `rtl`; its template's when none, else `ltr`, DOCE-PAGINATION-9.12) and the text each variable it shows had when last refreshed (`values`, a record of strings by key, such as `document.name` and `date.current`; never `page.current` or `page.total`, which the layout gives, DOCE-PAGINATION-8.8). They shall be the top node's attributes (`language`, `direction`, `values`), so they are saved, shared in a room and versioned with the document, and change only by an edit; each is left out when unset. A direction other than `ltr` or `rtl`, values that are not a record of strings, or a language that is not text, make the value no stored document (`isDocumentFile` is false) and are read as a setting of the wrong kind (DOCE-FORMAT-1.4, 1.5); a language that is text but no language tag shall not be read: it throws under the default policy and is left out and listed under a lenient one (DOCE-FORMAT-1.5). A file stored before these keys existed, which holds neither, shall read as it did, with both unset: it is laid out in its template's language, and its variables other than the page number and count show no text until a writer's editor stores their texts as it opens (DOCE-PAGINATION-8.4); a reader's editor, a viewer, a print and a server show them empty. The format version stays 1 while the format is not frozen (DOCE-FORMAT-8); a reader from before this change, which knows neither key, refuses a file holding them under the default policy (`unknown key language`) and, under a lenient one, leaves both out and lists them, laying the document out in its template's language with its variables empty. No such reader holds stored documents, so the case does not arise in practice. A variable reads only a stored key of its own, including one named like a member of every object. A missing key shows empty text.

Implementation: `src/model/document-values.ts`, `src/model/schema/core-nodes.ts`, `src/model/format/document-format-convert.ts`, `src/model/format/document-format-write.ts`
Verification: `src/model/format/document-format.test.ts`, `src/model/document-values.test.ts`

### DOCE-FORMAT-1.8 - Attribute values

`readDocumentFile` shall check every stored attribute it reads against one table of value rules (`stored-attr-rules.ts`) beside the kind its type takes (DOCE-FORMAT-1.4), as it checks a cell's span: a heading's level and a list of contents' depth shall be a whole number from 1 to 6, a paragraph's level one from 1 to the deepest (6), a numbered list's start one from 0 to 999,999, a linked code block's first line one from 1 to 999,999, a figure's or an image's width and height a number of pixels from 1 to 100,000, a table row's height null or a number of pixels from 1 to 10,000, a cell's text colour and background null or a colour as the colour controls write it, a hex colour, a colour's name or a colour function of numbers (`isCssColor`), so no other text reaches the cell's `style`, a caption, title or numbering setting `true` or `false`, and an element's id, writer, session and thread, a style, a language, a preset, a person and a variable's key text of at most 256 characters (null where it may be unset). A value outside its rule shall be a problem like a value of the wrong kind: under the default policy `readDocumentFile` throws a `DocumentFormatError` naming it, and under a lenient one the attribute takes its default, or a node that requires it is left out, and the problem is listed, so a stored value out of range is never kept and written back.

Implementation: `src/model/format/stored-attr-rules.ts`, `src/model/format/document-format-nodes.ts`
Verification: `src/model/format/stored-attr-rules.test.ts`, `src/model/format/stored-format-golden.test.ts`

### DOCE-FORMAT-1.9 - Body-only content

The kinds of content that only mean something in a section's own flow (`region-content.ts`, the one list a page header or footer also leaves out, DOCE-FORMAT-2.4) shall stand only where they work: a page break never in a table cell, a table header or a list item, where it breaks no page; and a footnote marker, a script block or a template block never inside one of its own kind, at any depth, as a footnote in a footnote's text has no number and no entry. A page break in a quote or a column, and a list of contents, figures or tables in any container, stay valid, as pagination lays them out there. A stored document holding one elsewhere shall not be read under the default policy: `readDocumentFile` throws a `DocumentFormatError` naming it, as `a page break cannot stand in table_cell`; under either lenient policy the node is left out, with its content, and listed with `kept: false`, so the rest of its container is read. The editor's commands never make them, and a paste leaves out the page breaks it would put in a cell or a list item, whether the target is one or the pasted content holds one (`dropHeldPageBreaks`); a file from an import or another writer of the format may hold them.

Implementation: `src/model/format/region-content.ts`, `src/model/format/document-format-nodes.ts`, `src/model/format/document-format-read-context.ts`, `src/engine/page-break-paste.ts`, `src/engine/clipboard.ts`
Verification: `src/model/format/body-only-content.test.ts`, `src/engine/page-break-paste.test.ts`

### DOCE-FORMAT-1.10 - Column widths

A table's column widths are stored on its cells (`colwidth`, a width in pixels for each column a cell spans, 0 or none for a width not known). `readDocumentFile` shall read a table as the table editing keeps its widths: a column some of its cells give a width gives the width the table editing reads for it (`TableMap`) in every cell that covers it, a cell spanning a column with no width holding 0 for it, and a column no cell gives a width keeps none, as a table of mixed widths does (DOCE-PAGINATION-10.5). So the table editing has nothing to write on a writer's first change, in that writer's name, which the room refuses from a writer who may only suggest (DOCE-COLLAB-7.2).

Implementation: `src/model/format/stored-table-widths.ts`, `src/model/format/document-format-nodes.ts`
Verification: `src/model/format/stored-table-widths.test.ts`

## DOCE-FORMAT-2 - Templates

### DOCE-FORMAT-2.1 - Stored template

A stored template (`TemplateFile`) shall hold `formatVersion` 1, its `id`, and optionally its `name`, its `parent`, and its `page`, `styles`, `header`, `footer`, `footnotes`, `references`, `changeBars`, `sections` and the host's own `extensions`, as `TEMPLATE_SHAPE` describes. A section may carry `extensions` of its own too. A scope's `styles.blocks` holds the block numbers no other setting gives (DOCE-PAGINATION-10.9). A key the format does not know is an error anywhere (DOCE-FORMAT-2.2), so a host keeps its own data under `extensions`. Lengths shall carry their unit (`px`, `pt`, `mm`, `cm`, `in`, `em` or `rem`), written plainly and never negative (`isTemplateLength`); only a font size may also be a percentage of the size around it (`isTemplateSize`), since a margin's, an indent's or a border's percentage would be of a width the layout engine does not size it by; colors shall be CSS colors written plainly (a hex color, a color's name or a color function of numbers, `isCssColor`), a line height shall be a multiple of the font size and a font weight a number. A header, footer or section's content shall be stored content (DOCE-FORMAT-1.1).

Implementation: `src/model/format/template-format.ts`, `src/model/format/template-format-shape.ts`, `src/model/format/template-format-validate.ts`
Verification: `src/model/format/template-format.test.ts`

### DOCE-FORMAT-2.2 - Setting validation

`isTemplateFile(value)` shall tell whether a parsed value is a valid stored template (`validateTemplateFile` without a schema finds no error in it). `validateTemplateFile(template, options)` shall return an error naming each setting the format does not know and each value not of its setting's kind, such as `template.page.margins.top must be a length with a unit, such as 12pt` or `template.styles.paragraph.size must be a font size with a unit, such as 12pt or 120%`; the template's custom properties carry only values of their kind (`cssLength`, `cssSize`), so the stylesheet falls back for any other, as the layout engine does; an absent or null setting shall be valid. A page's margins and a header's or footer's height and space to its content shall take an absolute length only (`px`, `pt`, `mm`, `cm` or `in`), since a page is laid out before any text, such as `template.header.spacingToContent must be an absolute length, such as 12pt or 20mm, not a font-relative one`; the layout engine and the stylesheet both read one that is not as none (DOCE-TEMPLATES-2.6). A footnote area's lengths may be in `em`, of its text's size. A setting is known by the format's own names only: one named like a member of every object, such as `constructor` or `__proto__`, shall be reported as not a template setting, whatever its value, and never make validation throw.

Implementation: `src/model/format/template-format-validate.ts`, `src/model/format/template-format-shape.ts`, `src/model/format/template-format-values.ts`, `src/model/templates/template-property-values.ts`
Verification: `src/model/format/template-format.test.ts`

### DOCE-FORMAT-2.3 - Identity, references and sections

A template's `id` shall use letters, digits, underscores and hyphens, its `name` at most 120 characters without control or formatting characters, and its `parent` shall not be itself. Its reference formats and links shall be keyed by known format keys, with the host's `referenceTypes` (DOCE-SCHEMA-4.1), and each format shall be valid. Its sections' names shall use lower-case letters, digits and underscores and be unique.

Implementation: `src/model/format/template-format-validate.ts`
Verification: `src/model/format/template-format.test.ts`

### DOCE-FORMAT-2.4 - Template content

Given a schema, `validateTemplateFile` shall read each content setting as stored content and report where it cannot be read. A header's or footer's content shall hold only what a page header or footer holds, blocks: a node it does not allow, such as a column layout, which only a section's content holds, shall be reported by its place, such as `template.header.content: [1]: a page header or footer does not allow columns`. Content only a document's body holds is reported at any depth, with or without a schema, by its place in the content: a manual page break, a list of contents, of figures or of tables, and a footnote marker, such as `template.header.content: [0].content[1]: a page header or footer does not allow a footnote marker`; a template keeps such content as stored, for its author to remove. A paragraph consisting only of a built-in list token, such as `{{list_of_tables}}`, is reported at its place in a region and kept as authored (DOCE-TEMPLATES-8.1). Region content errors and page size errors are reported independently. `TEMPLATE_SHAPE` names a region's content as a kind of its own, `regionContent`. Without a schema, content shall still be stored nodes (`{ type, attrs?, content?, text?, marks? }`), reported as `must be a list of content` where it is not, and the asset check shall visit the image nodes of content of that shape. A missing section shall still report its name error. A header or footer whose set height, or its height and its spacing to the content, takes more than its content may, a third of the page between its top and bottom margins (`regionMaxHeight`, DOCE-PAGINATION-11.10), shall be reported by that setting's place, the height, or else the spacing, such as `template.header.height takes more than a third of the page between its margins`. A region that takes exactly a third is valid, including when its settings use different units. Pass a resolved parent or use null for a root with no inheritance. The pages keep a set height and spacing whether or not the region holds content, so a region without content is read the same. A scope whose page, less its top and bottom margins and the least room its header and footer take (each its height and its spacing to the content), cannot hold three lines of its paragraph text (its size times its line height) shall be reported by its page setting's place, such as `template.sections[0].page leaves no room for three lines of text between its margins, header and footer`, unless a header or footer past its share is reported already; what the template does not set is read from `parent`, the template it inherits, resolved, or else from the base template. A section whose pages and settings break a rule of this requirement or of DOCE-FORMAT-2.5 as the template's own pages do is not reported again.

Implementation: `src/model/format/template-format-validate.ts`, `src/model/format/region-content.ts`, `src/model/format/template-format-room.ts`, `src/model/format/template-format-shape.ts`, `src/model/format/template-format-values.ts`, `src/model/templates/template-property-values.ts`
Verification: `src/model/format/template-format.test.ts`

### DOCE-FORMAT-2.5 - Room for text

Once a template's settings are of the right shape, `validateTemplateFile` shall report, for the template and each of its sections over what it inherits, each setting that leaves its pages unreadable, by its place in the scope:

- the margins, at `page.margins`, when the page's width less its left and right margins holds fewer than ten characters of the paragraph text, each half its size (five times the size);
- a font size anywhere in the scope's styles or footnote settings below 1pt, or one whose line (the size times the line height beside it, else 1) is taller than the room DOCE-FORMAT-2.4 measures down. A paragraph's own `em` and percentage sizes resolve against the layout's 12px default, and `rem` resolves against the 16px template root;
- a line height below 0.5 or above 5 times the font size;
- an indentation (a paragraph's, a list's, a list of contents level's, a numbering level's number or text indent, a quote's) that leaves fewer than those ten characters across;
- any other length of the styles or footnote settings, such as a space before or a footnote area's spacing, as large as the room the page leaves for text, down or across; a figure's default width is not bounded, since a figure is scaled to the text's width.

A relative size or length is read of the scope's paragraph size, and a paragraph's own of the root size, 16px. The bounds are generous: every template of the test fixtures and the base template meet them. A side the page leaves no room on is reported once, by its page, and not again by each length that exceeds it. Validation guards saving: a stored template that breaks a bound still loads, renders and lays out with its values as stored.

Implementation: `src/model/format/template-format-room.ts`, `src/model/format/template-format-bounds.ts`
Verification: `src/model/format/template-format.test.ts`, `test/fixtures/templates/template-fixtures.test.ts`, `test/fixtures/documents/regression-set.test.ts`

## DOCE-FORMAT-3 - Template inheritance

### DOCE-FORMAT-3.1 - One inheritance rule

`mergeTemplateFiles(parent, child)` shall merge a template over its parent into a copy: a setting that is absent or null takes the parent's value, objects merge setting by setting, a list replaces the parent's list whole, paragraph numbering levels included, except a list of contents levels, which merges level by level by its place, so a null level takes the parent's, a header or footer with `inherit: true` takes the parent's, and any other value, an empty string included, is the template's own, except a reference format left blank, which takes the parent's format. The merged template shall keep its own `id` and `parent`. Keys inside host extensions are ordinary data, including `header`, `footer` and `levels`; extension records merge by their own keys and their lists replace inherited lists. All host-defined contents kinds inherit their levels by position, including kinds whose names coincide with built-in setting names.

Implementation: `src/model/format/template-format-resolve.ts`
Verification: `src/model/format/template-format-resolve.test.ts`, `src/model/templates/template-settings.test.ts`

### DOCE-FORMAT-3.2 - Inherited chains

`resolveTemplateFile(template, options)` shall merge the chain a template inherits under it: its `parent`, that template's parent, and so on, and a template without a parent shall inherit the host's `baseTemplateId` unless it is that template. The host shall load each template through `loadTemplate`; `resolveTemplateFileAsync` shall take an asynchronous loader through the same steps. A chain that comes back to a template it holds shall stop there, and a template the loader does not find shall end it.

Implementation: `src/model/format/template-format-resolve.ts`
Verification: `src/model/format/template-format-resolve.test.ts`

### DOCE-FORMAT-3.3 - Parent cycles

`hasTemplateParentCycle(templateId, parentId, loadTemplate)` and its asynchronous form shall tell whether giving a template that parent would make its chain come back to it.

Implementation: `src/model/format/template-format-resolve.ts`
Verification: `src/model/format/template-format-resolve.test.ts`

### DOCE-FORMAT-3.4 - Section regions

`resolveSectionRegion(template, section, region)` shall give a section the template's page header or footer when the section has none or asks to inherit, and otherwise the section's region settings over the template's, field by field, so a section that sets only a height keeps the template's content and one that sets empty content shows none.

Implementation: `src/model/format/template-format-resolve.ts`
Verification: `src/model/format/template-format-resolve.test.ts`

### DOCE-FORMAT-3.5 - Heading formats follow the level above

Before a template's styles, or a section's, merge over what they inherit, a heading level that they leave without a numbering format shall take the format of the nearest higher heading level they set (`withInheritedHeadingFormats`), so styles that number heading 1 `A.1.1.` number heading 2 `A.1.`. An empty format is a format of its own: it numbers nothing and passes nothing down.

Implementation: `src/model/format/template-format-resolve.ts`, `src/model/templates/template-properties.ts`
Verification: `src/model/format/template-format-resolve.test.ts`

## DOCE-FORMAT-4 - Markdown

### DOCE-FORMAT-4.1 - Writing Markdown

`writeMarkdown(file)` shall write a stored document as Markdown with GitHub's tables, strikethrough and footnotes: headings, paragraphs and their formats, links, lists, quotes, fenced code with its language and caption, linked code, inline and display math, its stored `source`, between dollar signs, checklist items as task list items (`- [ ] `, `- [x] `), tables with their caption, figures and inline images as images, a figure with its caption, a figure's, a table's or a code block's caption in italics in its own formats, with its footnotes and its suggestions as any text's, rules, and footnotes as numbered definitions at the end; underline, superscript and subscript as HTML; page breaks and lists of contents left out, but for lists of abbreviations (DOCE-FORMAT-4.10). A link whose address a link may not hold (DOCE-SCHEMA-3.8) is written as its text.

Implementation: `src/model/format/markdown.ts`, `src/model/format/markdown/blocks.ts`, `src/model/format/markdown/inlines.ts`
Verification: `src/model/format/markdown.test.ts`

### DOCE-FORMAT-4.2 - Suggestions and escapes

The suggestions shall be written as if accepted, or rejected when asked (`suggestions`), and the characters Markdown reads as formatting escaped in text, a dollar sign and a double brace among them, so that text never reads back as math or a variable. What Markdown would read at the start of a line as a block, a heading's number sign, a list item's marker or number, or a rule, shall be escaped there, also after a line break; the spaces at the edges of formatted or linked text shall be written outside its markers, found in time that grows with the text's length, however many spaces it holds; and a pipe in code or math inside a table shall be escaped, so it does not end the cell. Adjacent text with identical written formats shall use one set of delimiters, including runs split by a comment anchor.

Adjacent text runs whose bold, italic or strikethrough delimiters would touch shall use HTML formatting tags for those marks, so the delimiters cannot change their formats or read back as text. The writer shall also use those tags when punctuation inside a delimiter touches a word character outside it, preventing the delimiter from opening or closing. Elsewhere it shall use Markdown delimiters.

Rejecting a block format change shall use its recorded block type and attributes with its existing identity, as in DOCE-FORMAT-5.3.

Implementation: `src/model/format/markdown/escape.ts`, `src/model/format/markdown/inlines.ts`, `src/model/format/markdown/blocks.ts`, `src/model/format/left-out.ts`
Verification: `src/model/format/markdown.test.ts`, `src/model/format/markdown-fidelity.test.ts`, `src/model/format/markdown-round-trip.test.ts`, `src/model/format/docx.test.ts`

### DOCE-FORMAT-4.3 - Suggested blocks

A writer that writes the suggestions as accepted shall leave out each block suggested for deletion, such as a figure, a table or the paragraph a suggestion splits, and one that writes them as rejected each block suggested as an insertion (`isLeftOut`), with its content; a list item whose blocks are all left out shall be left out with its marker.

Implementation: `src/model/format/left-out.ts`, `src/model/format/markdown/blocks.ts`
Verification: `src/model/format/markdown.test.ts`, `src/engine/suggested-tables.test.ts`

### DOCE-FORMAT-4.4 - Fidelity

Code shall be fenced by a run longer than any it holds, three at least for a block. The fence shall use backticks, except for a code block whose language contains a backtick, which shall use a tilde fence with a space after the opening fence when the language starts with a tilde. A code span that starts or ends with a backtick shall be padded with a space. A quote's blank lines shall keep its marker, so that its paragraphs and the blank lines of its code stay in one quote; a line break in a heading shall be written `<br>`, as a heading is one line; the spaces a paragraph starts with shall be left out, as Markdown reads a paragraph without them and four of them as code. In inline math, a dollar sign no backslash escapes shall be escaped, and empty inline math left out. A link's address shall be written so that nothing in it ends the link: a space, a control character, a backslash or an angle bracket percent-encoded and a parenthesis escaped, with the link's title quoted after it; a code span keeps its link. An entity reference in text and a heading's closing run of number signs shall be escaped. A footnote definition shall indent its continuation lines, keeping all of its line breaks in the note. Choosing a code fence shall take work proportional to the code length, even with many backtick runs. A table's merged cell shall be written in its first place, and the places it covers left empty, so each row is as wide as the table; a stored span is read as a whole number from 1 to 1000 (`storedSpan`), as the reader takes it, since the writer takes a stored file as it is; a cell's paragraphs and line breaks shall be joined by `<br>` on its one line. A figure or image stored by asset shall be written at the address `values.asset({ id, revision })` gives (`getAssetAddress`, DOCE-FORMAT-5.3), else at its own `src`, and a figure with no address as its caption alone. A code span containing only spaces shall preserve their count. Finding a table’s width shall work for more rows than a single function call can take as arguments. A rule at the start of a document must remain a rule when followed by another rule. A heading made up of number signs keeps them. Consecutive lists of the same kind keep their boundaries and start numbers. Link and image destinations and link titles preserve literal entity references and stay in their table cell when they contain pipes. A literal exclamation mark immediately before a link stays text.

The writer shall use `<br>` for a line break that ends a paragraph or footnote, including when it is the entire content. A line break in a caption shall use `<br>` to keep the caption on one source line. A digit immediately after dollar-delimited inline math shall use a character reference so the math's closing delimiter remains valid.

Inline math with a space or tab at either source edge, a line break in its source or an unpaired trailing backslash shall use the schema's inline math span (`data-inline-type="latex"`). It shall keep the exact source in its `data-inline-content` attribute and visible text, encoding quotes, ampersands, angle brackets, table pipes, tabs and line breaks as character references. It shall read back as inline math even when it is the only content in a paragraph.

Implementation: `src/model/format/markdown.ts`, `src/model/format/markdown/escape.ts`, `src/model/format/markdown/inlines.ts`, `src/model/format/markdown/math-html.ts`, `src/model/format/markdown/tables.ts`, `src/model/format/writer-values.ts`
Verification: `src/model/format/markdown-fidelity.test.ts`, `src/model/format/markdown-round-trip.test.ts`

### DOCE-FORMAT-4.5 - Values and format changes

Markdown shall first use the escaped text from `values.variable(key)`. If the host supplies no text, the default `variableMode: 'tokens'` shall write `{{key}}` so it reads back as a variable. With `variableMode: 'resolved'` the writer shall use the stored fixed value before falling back to the same placeholder. An empty string is a value. Page counters never use a stored value. Tags and entities in a variable value shall be written as literal text. In resolved mode, a line break in a value becomes an inline `<br>` so it cannot start a new Markdown block. A template block shall be written as the blocks it holds, what its markup rendered last with the texts the document stored (DOCE-TEMPLATES-9.1); one that holds none is left out. When the suggestions are written as rejected, text whose format a suggestion changed shall be written in the formats it had before. Rejecting a suggested link change shall restore its previous destination or plain text if it had no link.

Implementation: `src/model/format/markdown/inlines.ts`, `src/model/format/markdown/blocks.ts`, `src/model/format/fixed-values.ts`, `src/model/format/markdown.ts`
Verification: `src/model/format/markdown-fidelity.test.ts`, `src/model/format/markdown-round-trip.test.ts`

### DOCE-FORMAT-4.6 - Title and front matter

`frontMatter` shall be written first as YAML front matter between `---` lines, each property's value as JSON, which YAML reads as the same value, and a key YAML would not read as itself quoted; a property whose value is undefined is left out. `title` shall be written next as a level-1 heading.

Implementation: `src/model/format/markdown/front-matter.ts`, `src/model/format/markdown.ts`
Verification: `src/model/format/markdown-appendix.test.ts`

### DOCE-FORMAT-4.7 - Comment threads

The comment threads given as `threads` (a host's `CommentThread` is one) shall be listed after the text under a "Comments" heading, in the order of their first anchor in the document and threads with none, such as one about the whole document, last. Each shall name the text it is on, or the document, and whether it is resolved, with its comments in order, each by its author's name (`person`, or the id when it gives none) and date. A reply still being written or that failed, a deleted reply and a deleted thread shall not be listed, and a thread with no comment left is not listed.

Implementation: `src/model/format/markdown/appendix.ts`
Verification: `src/model/format/markdown-appendix.test.ts`

### DOCE-FORMAT-4.8 - Suggestion list

With `suggestionList`, the document's suggestions shall be listed under a "Suggestions" heading, in the order of their place in the document, one item for each suggestion by its id or thread: what it inserts, deletes, replaces or formats, with a block that holds no text, such as a figure, named by its type, and its author's name when it is stored. Neither list shall be written when there is nothing to list.

Implementation: `src/model/format/markdown/appendix.ts`
Verification: `src/model/format/markdown-appendix.test.ts`

### DOCE-FORMAT-4.9 - Golden Markdown

`test/fixtures/markdown/` shall hold each regression-set document (`test/fixtures/documents/`) as `writeMarkdown` writes it, the comments document with its threads and suggestion list and with its suggestions rejected, the variables document with its values, title and front matter, and the figures document with its asset addresses; each document shall be written exactly as its golden file.

Implementation: `src/model/format/markdown.ts`
Verification: `src/model/format/markdown-golden.test.ts`

### DOCE-FORMAT-4.10 - Lists of abbreviations

`writeMarkdown` shall write a list of abbreviations as a two-column table, `Abbreviation` and `Expansion`, of the entries the document's abbreviations cite, each once, in the order the list shows them (`compareAbbreviations`), each cell escaped as text; a document citing none writes no table. Other lists of contents stay left out. Only citations visible in the chosen suggestions mode shall appear in the table.

Implementation: `src/model/format/markdown/abbreviations.ts`, `src/model/format/markdown/blocks.ts`, `src/model/format/markdown.ts`
Verification: `src/model/format/markdown.test.ts`

## DOCE-FORMAT-5 - Word processing documents

### DOCE-FORMAT-5.1 - Archives

`writeZip(entries)` shall write the files, in order, to a zip archive with each file deflated and its CRC-32, followed by the central directory, the same files always making the same archive whatever the time zone. fflate writes it (`zipSync`), with a fixed date of 1 January 1980.

Implementation: `src/model/format/zip.ts`
Verification: `src/model/format/docx.test.ts`

### DOCE-FORMAT-5.2 - Writing a word processing document

`writeDocx(file, { template, suggestions, values, comments, images, contentsLabels })` shall write a stored document as an Office Open XML word processing document, faithful to its resolved template (the base template when none is given): headings, paragraphs and their formats, links (a link whose address a link may not hold, DOCE-SCHEMA-3.8, written as its text), lists, quotes, code as one paragraph per block with its lines parted by line breaks, math as Word equations (DOCE-FORMAT-5.14), tables, page breaks, rules, figures and images as their pictures (DOCE-FORMAT-5.12), a signature as its signer's name underlined as a line to sign on (a line alone for an unnamed one), each caption with its numbered label, in its formats with its footnotes and comments, lists of contents (DOCE-FORMAT-5.13), and footnotes, its suggestions accepted or, when asked, rejected. A node the writer does not know is written as its content; one with no content is left out and reported to the host's `onLeftOut` with its type and the reason `unknown`, and a picture without a file the writer can embed with the reason `image-unavailable`, so nothing is dropped without a trace. Each part shall name the addresses it links to and the picture files it draws by its own relationships (the document's, a footnote's, a header's or a footer's), and the characters XML cannot hold, control characters other than the tab and the line breaks, shall be left out of every part. The parts use the style ids, numbering names and section list a reader shares (DOCE-FORMAT-5.4 to 5.7). Every part in the word processing namespace shall be valid against the transitional WordprocessingML schema, its elements in the schema's order: the tests validate every regression document and the crafted cases against it (`test/fixtures/docx/schema`, `test/word-schema.ts`), Word's own later extension attributes aside. A release checks a sample of the regression set in a word processor by hand.

Implementation: `src/model/format/docx.ts`, `src/model/format/docx/blocks.ts`, `src/model/format/docx/inline.ts`, `src/model/format/docx/package.ts`, `src/model/format/left-out.ts`
Verification: `src/model/format/docx.test.ts`, `src/model/format/docx-cases.test.ts`, `src/model/format/docx-regression.test.ts`

### DOCE-FORMAT-5.3 - What a writer leaves out and resolves

Every writer shall apply one rule to a document's suggestions (`isLeftOut`, `keepAcceptedContent`): written as if accepted, it leaves out a suggested deletion; written as if rejected, a suggested insertion; a block suggested whole, such as a figure, by its `suggestionKind`, inline content by its insertion or deletion mark, and a suggested paragraph break by its block's `suggestionBreak`: a block whose break goes, taken away when accepted or added when rejected, is written joined into the paragraph or heading before it. A writer shall resolve the values the document names but does not hold through the host's `values` (`WriterValues`): a variable as the text the host gives, else the text the document stored for its key when its variables were last refreshed (`values`, DOCE-FORMAT-1.7, a key of the record's own only) (`getVariableValue`), or its key in double braces when neither has one (`getVariableText`), and an asset as the address the host gives, or the node's own `src` (`getAssetAddress`). The word processing writer writes a variable with neither value empty, as the editor shows it, in its tagged content control, in the body and in page headers and footers alike. It shall flag this blank result as a Word placeholder (`w:showingPlcHdr`) so it remains distinguishable from a fixed empty string on import.

When rejecting formatting, the writer shall use the block type and attributes recorded in `suggestionFormat` and the previous inline formats. It shall retain the block's identity and apply pending paragraph breaks in the same reading, without modifying the stored file.

Implementation: `src/model/format/left-out.ts`, `src/model/format/writer-values.ts`, `src/model/format/docx.ts`
Verification: `src/model/format/left-out.test.ts`, `src/model/format/docx.test.ts`, `src/model/format/docx-cases.test.ts`

### DOCE-FORMAT-5.4 - Template styles in a word processing document

The template's styles shall become the document's styles, by ids a reader shares: the paragraph style as `Normal`, the title as `Title`, heading levels as `Heading1` to `Heading6` with their outline levels, paragraph levels 2 to 6 as `ParagraphLevel2` to `ParagraphLevel6`, each custom style as `Custom_<key>` named by its key, and the list, quote, code, caption, table header and footnote styles, a figure's caption in Word's `Caption` and a table's and a code block's in `TableCaption` and `CodeCaption`, based on it, their labels in `CaptionLabel`, `TableCaptionLabel` and `CodeCaptionLabel`, each with its font, size, weight, italics, underline, color, line height, alignment, spacing and background. A heading or paragraph in a custom style takes that style, a heading keeping its outline level. The quote and table header styles shall apply inside their own containers; the quote style stands in on both sides by the template's quote indent (`blocks.quoteIndent`, a length in `em` being of the paragraph's size) and is not italic, as the editor sets quotes. Inline code shall be in the `InlineCode` character style, the code block's font and size. Each nested table styles its own cells. Bold and italics shall apply to complex scripts too (`w:bCs`, `w:iCs`), and a run of right-to-left letters, such as Hebrew or Arabic, shall be marked right to left (`w:rtl`). A template section that sets its own styles shall have each paragraph style they change written again with the whole of what it sets through the styles it is based on, under the id `Section<n><id>` (`n` counting such sections from 1 in the order the document first names them), named `<name> (<section name>)` and based on the template's style of the same id, so a reader knows it for that style; the paragraphs of that section, its page header's and its footer's take those styles, a paragraph with no style of its own the section's `Normal`, and a style the section does not change stays the template's. A section's caption styles keep the template's text color, unless the section sets its captions' own, as the editor draws a caption in the document's text color whatever color the section gives its paragraphs. The document's language (DOCE-FORMAT-1.7: its own, else its template's, else `en`) shall be every run's language (`w:lang` in the default run properties), and a document that runs right to left (its own direction, else its template's) shall write every paragraph right to left (`w:bidi` in the default paragraph properties) and every section too, its alignment left and right then its start and end, as the editor reads them (DOCE-PAGINATION-9.12).

Implementation: `src/model/format/docx/styles.ts`, `src/model/format/docx/section-styles.ts`, `src/model/format/docx/word-properties.ts`, `src/model/format/docx/word-xml.ts`, `src/model/format/docx/paragraphs.ts`
Verification: `src/model/format/docx/styles.test.ts`, `src/model/format/docx/sections.test.ts`, `src/model/format/docx/bookmarks.test.ts`, `src/model/format/docx-regression.test.ts`, `src/model/format/docx.test.ts`

### DOCE-FORMAT-5.5 - Numbering in a word processing document

Headings and paragraphs of the document's structure shall be numbered with the word processor's own numbering, from the template's formats, prefixes and suffixes as the editor numbers them (`Headings` and `Paragraphs` definitions per numbering scope, paragraphs only in a scope whose paragraph format is switched on and numbers a level (`hasParagraphNumbers`, the editor's own rule, DOCE-NUMBERING-6.1), whatever a level's own format says, so that under the base template no paragraph shows a number, a section that restarts numbering starting them again, the paragraphs counting again after each heading, at the levels of their displayed depth under it and after its number, DOCE-NUMBERING-6.5); lists shall use the template's bullet and number format (`Bullets` and `Numbers`), each numbered list counting from its start, a checklist item's text led by its box, `☒` or `☐`, and a space, in place of its bullet (an instance of `Bullets` whose levels show none), a ticked item's text struck through, as the editor shows them; and the captions of tables, figures and code, and the numbers of equations, shall show their numbers as the editor counts them, the caption's label in the `CaptionLabel` style. Headings and paragraphs in lists, tables, quotes and page regions, the title, and a heading stored as `numbered: false` are not numbered; such a heading moves no heading or object counter, though the paragraphs after it count again. In a scope that numbers no paragraphs, every level of its `Paragraphs` definition shows nothing and is followed by nothing, and only a paragraph in a custom style below level 1 takes that numbering, which keeps its level for a reader. A level's elements are written in the schema's order (start, format, suffix, text, justification, indentation).

Implementation: `src/model/format/docx/numbering.ts`, `src/model/format/docx/numbering-levels.ts`, `src/model/format/docx/lists.ts`, `src/model/format/docx/counting.ts`, `src/model/format/docx/paragraphs.ts`, `src/model/format/docx/tables.ts`, `src/model/numbering/paragraph-numbering.ts`
Verification: `src/model/format/docx/numbering.test.ts`, `src/model/format/docx/quotes-lists.test.ts`, `src/model/format/checklists-format.test.ts`, `src/model/format/docx-regression.test.ts`, `src/model/format/docx-cases.test.ts`

### DOCE-FORMAT-5.6 - Sections, pages and regions in a word processing document

Each stored section shall be a section of the document, with its template section's page size, orientation and margins over the template's, and its page header and footer, the section's own over its template section's over the template's, with `page.current` and `page.total` as page fields and other variables as their values in content controls tagged `variable:<key>`. Once any section has a header or footer, every section names its own. A table, code block, figure or display equation in a page header or footer shall show its caption without a label and its equation without a number, and move no counter, as the editor counts the body's objects only. The settings shall list each section's template section name in order (`sections`). An ordinary variable whose key is also an object member name shall keep its named content control. As in the editor, a section whose page header has content shall start it at the top margin and its body after the header's height and space to the content (`height` and `spacingToContent`, its template section's over the template's); the header ends in an empty paragraph exactly as tall as that space, so where its content is taller than its height the word processor moves the body past both, as the editor does. A footer likewise above the bottom margin, its space leading it. A region's blocks stand with no space around them, as the editor lays them out. A section whose header or footer has no content keeps its margin alone, its empty region at the page's edge.

Implementation: `src/model/format/docx/sections.ts`, `src/model/format/docx/regions.ts`, `src/model/format/docx/notes.ts`, `src/model/format/docx/tables.ts`, `src/model/format/docx/blocks.ts`
Verification: `src/model/format/docx-regression.test.ts`, `src/model/format/docx-cases.test.ts`, `src/model/format/docx/sections.test.ts`

### DOCE-FORMAT-5.7 - Footnotes and comments in a word processing document

Footnotes shall be numbered as the template numbers them, through the document or on each page, each note's number followed by its section's suffix (`footnotes.suffix`, in the footnote reference style, which a reader leaves out of the note's text), the notes the template's entry spacing apart (`entrySpacing`, after each note unless the footnote text sets its own; a length in `em` is of the footnote text's size), under the word processor's own separator line with the template's space to the notes below it (`spacingToContent`), or no line when the template switches it off; the line's thickness and color stay the word processor's. The comment threads the host passes (`comments.threads`) that the document anchors shall be written as comments around their text, one per entry with its author's name (`comments.authorName`) and date, the replies linked to the opening comment, and a resolved thread marked done; a thread the document does not anchor, or that is left out with its text, a deleted thread and a deleted reply are not written. A footnote holds no comment range or reference, which word processors do not all open: a thread on a footnote's text (DOCE-COMMENTS-1.15) is written around the footnote's reference in the text that holds it, and a thread from the body into a note ends after that reference.

Implementation: `src/model/format/docx/comments.ts`, `src/model/format/docx/inline.ts`, `src/model/format/docx/notes.ts`, `src/import/docx/docx-notes.ts`
Verification: `src/model/format/docx/comments.test.ts`, `src/model/format/docx-round-trip.test.ts`, `src/model/format/docx-regression.test.ts`, `src/model/format/docx-cases.test.ts`, `src/model/format/docx/sections.test.ts`

### DOCE-FORMAT-5.8 - Reading back a written document

A document the writer writes shall read back with the library's reader (`readDocx`, DOCE-IMPORT) into the same template sections, blocks, heading levels, paragraph levels and styles, footnotes, merged table cells and ordered list starts at each supported level. With `suggestions: 'rejected'`, runs shall use the formats and links recorded before their suggested formatting changes. The writer flattens columns, scripts and template blocks into their content. A list of contents does not read back, as the reader leaves out the lists a word processor builds (DOCE-IMPORT). The writer writes linked code as code, writes display math as a paragraph, writes a figure without a picture file as its alternative text, and flattens nested quotes.

Implementation: `src/model/format/docx.ts`
Verification: `src/model/format/docx-round-trip.test.ts`, `src/model/format/docx/sections.test.ts`

### DOCE-FORMAT-5.9 - Tables in a word processing document

A table shall be laid out as the editor lays it out across its column: each column at its stored width, the rest of the text width (the section's page width less its side margins, or the cell's width for a table inside a cell) shared equally among the columns that store none, the table as wide as its columns; where the width is not known, the word processor fits the columns that store none to the text width. Its lines shall be the template's table border, one pixel wide for a table set to the pixel grid (`table-border-1px`), only above, below and between its rows for one ruled by rows (`table-border-horizontal`), and none for a borderless one (`table-border-none`). A row shall keep the tallest height its cells set (`rowHeight`) at least. A cell's stored span shall be read as a whole number from 1 to 1000 (`storedSpan`), as the reader takes it: the writer takes a stored file as it is, and a span past the limit shall not make it build a row that long. A cell shall sit its content in the middle unless it sets top or bottom, align its paragraphs to the center or the right when it says so, a paragraph's own alignment kept, and color its text when it sets a color, a link and a run with its own color kept. A table's columns shall run right to left in a right-to-left document (DOCE-FORMAT-5.4). A table in a page header or footer takes no room inside its cells.

Implementation: `src/model/format/docx/tables.ts`, `src/model/format/docx/direct-properties.ts`, `src/model/format/docx/sections.ts`
Verification: `src/model/format/docx/tables.test.ts`

### DOCE-FORMAT-5.10 - Internal links in a word processing document

Every element of the document that a link to `#<id>` or a reference to one of the document's own elements (`internal-…`, not broken) points at shall be written with a bookmark around its first paragraph's text (a captioned object's caption when it leads it), named `_` and the element's id with each character other than a letter, a digit or `_` written `_`, at most 40 characters, once; each such link and reference shall be a hyperlink to that bookmark (`w:anchor`), a link in the link style and a reference in its own formats, so they work in the word processor as in the editor and its print. A broken reference and a citation of another document stay text, and a link to another address keeps its relationship. When a suggested link change is rejected, the bookmark shall mark the target of the restored link. Bookmarks shall also be written for targets cited only in a resolved page header or footer.

Implementation: `src/model/format/docx.ts`, `src/model/format/docx/bookmarks.ts`, `src/model/format/docx/inline.ts`, `src/model/format/docx/blocks.ts`
Verification: `src/model/format/docx/bookmarks.test.ts`, `src/model/format/docx-round-trip.test.ts`

### DOCE-FORMAT-5.11 - Quotes, lists and text in a word processing document

A quote shall stand its blocks in by the template's quote indent on both sides, as the editor lays it out: each paragraph by that much more than its own indent, a quote inside it by its own more, a list's items at their level's indent and the quote's, the other paragraphs of an item under its text, and a table from its leading edge, its columns sharing the narrower width (DOCE-FORMAT-5.9). The quote's space above and below it stays the paragraphs' own. A tab and a line break in a text node shall be the word processor's own tab and line break, as the editor shows them, and inline code shall be in the code's font, set on the run too so a reader knows it for code whatever the font.

Implementation: `src/model/format/docx/blocks.ts`, `src/model/format/docx/direct-properties.ts`, `src/model/format/docx/lists.ts`, `src/model/format/docx/inline.ts`, `src/model/format/docx/styles.ts`
Verification: `src/model/format/docx/quotes-lists.test.ts`

### DOCE-FORMAT-5.12 - Pictures in a word processing document

A figure and an inline image shall be drawn in line as the word processor's own picture, its file embedded once in the package however often it is drawn (`word/media/`, its format's content type by extension), at its stored size, else its file's natural size, narrowed whole to the width it stands in (the text width, a cell's, a quote's less its indent) and, for a figure set across the page (`fit-page-width`), scaled whole across that width, with its alternative text as the drawing's description. A figure set to the center or the right shall stand there with its caption beside it; one set to the left or to nothing at the start, as the editor lays it out. The writer reads no address: a `data:` address holds its file, and for any other address (the asset's, `getAssetAddress`), or a `data:` address whose file a word processor does not draw (an SVG), the host hands in the file's bytes through `images(address)`. Only a PNG, JPEG, GIF or BMP file, known by its bytes, is embedded; a picture without one, such as an SVG the host draws nothing for or an address it gives nothing for, shall be written as `[Picture: <alt>]` (`[Picture]` without alternative text), never its address, and reported to `onLeftOut` (`image-unavailable`). A signed signature's strokes shall stand as a picture above the signer's name and its line (DOCE-FORMAT-5.2), fitted whole into the box the editor draws them in (`SIGNATURE_DRAWING`), drawn by the host from their SVG (`formatSignatureSvg`), which it is handed as a `data:image/svg+xml` address; strokes the host draws nothing for leave the name and its line alone, reported to `onLeftOut` (`signature`, `image-unavailable`).

Implementation: `src/model/format/docx/pictures.ts`, `src/model/format/docx/blocks.ts`, `src/model/format/docx/inline.ts`, `src/model/format/docx/package.ts`, `src/model/format/docx.ts`
Verification: `src/model/format/docx/pictures.test.ts`, `src/model/format/docx-round-trip.test.ts`

### DOCE-FORMAT-5.13 - Lists of contents in a word processing document

A list of contents of a kind the editor lists by default (`DEFAULT_CONTENTS_KINDS`) shall be written as the editor shows it: its title (the template's custom title, else the host's word for it, `contentsLabels`, as the editor is given, else the editor's own) in `TOCHeading`, then its entries as the editor counts them (`catalogDocument` over the document under its resolved template): a table of contents' headings down to its depth (`depth`, every level when it has none), each in `TOC1` to `TOC6` by its level, its number a space before its text; the other lists' entries in `TableofFigures`, a number and its kind's separator before the text, grouped as the list shows its groups (`referenceFilter`), each group under its heading; or what the list shows when it lists nothing. Each entry links to a bookmark on what it names (DOCE-FORMAT-5.10). These styles take the template's list levels' type, indentation and spacing, a table of contents' title's type and the list of figures' first level for the other lists. A table of contents, and a list of figures, tables or code, stands inside the field a word processor builds it by again (`TOC` over the heading levels to its depth, or over the caption style, `caption`, `Table Caption` or `Code Caption`), marked to be updated, so the word processor adds the page numbers, which the writer cannot know without the layout, when it updates the document's fields; a list it cannot build (equations, references, abbreviations) is its entries alone. A list of another kind is left out and reported to `onLeftOut` (`unknown`).

The writer shall compute the catalog, contents numbers and bookmark destinations in the same accepted or rejected reading as the body. Cached field results shall match the visible headings before any field refresh. A heading removed by the requested reading shall take no number, entry or bookmark. A link to a removed target shall keep its text.

Implementation: `src/model/format/docx/contents.ts`, `src/model/format/docx/styles.ts`, `src/model/contents/contents-labels.ts`, `src/model/format/docx.ts`, `src/model/format/left-out.ts`, `src/model/format/docx/bookmarks.ts`, `src/model/format/docx/inline.ts`
Verification: `src/model/format/docx/contents.test.ts`, `src/model/format/docx.test.ts`

### DOCE-FORMAT-5.14 - Equations in a word processing document

Inline and display math shall be written as Word equations (Office Math), built from their stored LaTeX `source` by the table the Word reader shares (`word-math.ts`), so an equation that goes out and back keeps its form: fractions (`\frac`, `\binom`, `\genfrac`), roots, scripts, n-ary operators with their limits (`\sum`, `\int` and the rest, over the term after them), delimiters (`\left`, `\middle`, `\right`, `\mid` between them), accents, bars, `\underset` and `\overset`, braces with their labels, matrices and cases (`matrix`, `pmatrix`, `bmatrix`, `Bmatrix`, `vmatrix`, `Vmatrix`, `cases`), equation arrays (`aligned`, `gathered` and their kin, and lines parted by `\\`, each `&` written as Word's alignment point), functions upright with their operand and limits (`\sin`, `\lim`, `\operatorname`), boxes, phantoms, text (`\text`), math alphabets (`\mathbf`, `\mathbb` and the rest), Greek letters, symbols and spaces. A command the table does not know is written as its source, with the groups that follow it, as plain text in the equation, and LaTeX that does not read at all as its whole source, so no math is lost and the writer never fails on it. Display math stands centred in its own paragraph, or, with its number, centred on the text's width between tabs, the number at the right margin.

Implementation: `src/model/format/docx/equations.ts`, `src/model/format/docx/equation-commands.ts`, `src/model/format/docx/latex-tokens.ts`, `src/model/format/docx/omml.ts`, `src/model/format/docx/word-math.ts`, `src/model/format/docx/blocks.ts`, `src/model/format/docx/inline.ts`
Verification: `src/model/format/docx/equations.test.ts`, `src/model/format/docx.test.ts`

## DOCE-FORMAT-6 - HTML interchange

### DOCE-FORMAT-6.1 - Writing and reading HTML

`writeHtml(doc, document)` shall write a document's content as the schema writes each node, and `readHtml(html, schema, document)` read HTML as the schema reads markup, from an inert document so nothing in it runs or loads.

Implementation: `src/model/format/html.ts`
Verification: `src/model/format/html.test.ts`

### DOCE-FORMAT-6.2 - Word processor HTML

HTML from a word processor (`isWordHtml`) shall be cleaned of the word processor's own markup before it is read or pasted (`cleanWordHtml`, which the clipboard runs, DOCE-EDITING-5.1): conditional comments, Office elements, its style sheets, its class names and the styles they carry are dropped, other styles kept, and runs of its list paragraphs become nested bulleted or numbered lists, a paragraph of another list, of another instance of a list (one numbered again from its start) or of the other kind starting a list of its own. Its tracked changes read as accepted, so deleted runs are dropped and inserted runs keep their text, and its comments' references, ranges and texts are dropped: none of them becomes a suggestion or a comment (D12). Rebuilt list paragraphs keep their non-Office attributes and inline formatting. A decimal list fragment starts at its first visible number at each level.

The reader shall distinguish Office attributes in markup from literal prose about those attributes, so ordinary HTML retains its text and review marks.

Implementation: `src/model/format/html.ts`, `src/engine/clipboard.ts`
Verification: `src/model/format/html.test.ts`, `src/engine/clipboard.test.ts`, `e2e/full-editor.spec.ts`

### DOCE-FORMAT-6.3 - HTML content for regions and sections

`readHtmlContent(html, schema, document)` shall read HTML, such as a template header's or a section's content a host keeps as markup, as stored content: its blocks as the schema reads them, inline text in paragraphs, word processor markup cleaned, from an inert document so nothing in it runs or loads. Variables stay variables, and `{{key}}` tokens stay text for the template's content to read (DOCE-TEMPLATES-8.1). Only what the schema reads survives: scripts, event attributes, styles and elements it does not know are dropped. `writeHtmlContent(content, schema, document)` shall write stored content as the HTML its blocks write, which `readHtmlContent` reads back the same.

A section fragment with footnotes shall write the entries after the blocks using the schema's footnote area. The reader shall attach each entry to its citation by id. A citation with no matching entry remains empty, and an uncited entry does not become body text. A reader of only the body blocks, such as the region source dialog, shall exclude the footnote area.

Implementation: `src/model/format/html.ts`
Verification: `src/model/format/html.test.ts`

### DOCE-FORMAT-6.4 - Static HTML

`writeStaticHtml(doc)` from `./document` shall write a document's content as HTML text with no DOM, each node and mark as its type's `toDOM` output spec writes it and a mark kept open across the nodes that share it, as ProseMirror's serializer does, so it gives the markup `writeHtml` gives, text and attribute values escaped as a browser writes them. A type whose `toDOM` gives a DOM node rather than an output spec shall make it throw.

Implementation: `src/document/static-html.ts`, `src/document/html-output.ts`
Verification: `src/document/static-html.test.ts`, `test/extension-guide.test.ts`, `test/node-entry.test.ts`, `src/document/html-output.test.ts`

## DOCE-FORMAT-7 - Contract tests

Committed snapshots lock what stored and pasted documents depend on. Until the owner's switch to the library, a change to any of them shall come with the matching change to this spec or to DOCUMENT-SCHEMA.md and the updated snapshot, and needs no upgrade step; from the switch on, it shall also step `formatVersion`. A snapshot is updated with `npx vitest run -u` on the test that holds it, never by editing the test's expectations away.

### DOCE-FORMAT-7.1 - Schema fingerprint

The document schema's fingerprint shall match the committed `src/model/schema/schema-fingerprint.snapshot.json`: each node and mark type in schema order with its ordinal, its group, content and marks expressions and flags, each attribute's default (or that it is required) and the kinds of value it takes, its parse rules, and the markup it writes with its attributes at their defaults and with every attribute set. A change to an attribute default, a parse tag or the markup a type writes shall fail the test.

Implementation: `src/model/schema/document-schema.ts`, `src/model/schema/node-order.ts`
Verification: `src/model/schema/schema-fingerprint.test.ts`

### DOCE-FORMAT-7.2 - Stored-format golden files

`test/fixtures/format/` shall hold a stored document for every stored node type, a type that sits only inside another (list items, table rows and cells, columns) within its parent's file, and one for every stored mark type, with each stored attribute set away from its default, and a node other than text that carries marks. Each shall read and write back unchanged (DOCE-FORMAT-1.1), and a stored type or attribute name that changes shall fail to read.

Implementation: `src/model/format/document-format.ts`, `src/model/format/document-format-convert.ts`
Verification: `src/model/format/stored-format-golden.test.ts`

### DOCE-FORMAT-7.3 - Plugin and fragment-rule registries

The editing plugins (DOCE-EDITING-3.1) shall run in a recorded order of plugin keys, with and without a template and from `createDocumentEditing` and its kit extension alike, and `FRAGMENT_RULES` shall record which types split, the attributes their whole block takes, and which join or continue by their own rule, naming only schema types and attributes.

The marks on the entries of suggested footnote markers (DOCE-FOOTNOTES-1.8) follow footnote numbering, and the body selection view runs after them and before the comment draft plugin so both editor configurations draw and edit a selection over section bodies (DOCE-EDITING-2.6).

The `dispatch-receipts` plugin follows `comment-anchors` and precedes `suggestion-refusal` in the editing registry.

Implementation: `src/engine/document-editing.ts`, `src/model/pagination/fragments.ts`, `src/engine/dispatch-receipt.ts`
Verification: `src/engine/features.test.ts`

## DOCE-FORMAT-8 - Format versions

The stored formats freeze at version 1 on the day of the owner's switch to the library (D11). Until then a change to them needs only the matching spec change and updated snapshots (DOCE-FORMAT-7). From then on, a change to a stored name also steps `DOCUMENT_FORMAT_VERSION` or `TEMPLATE_FORMAT_VERSION` and adds an upgrade step.

### DOCE-FORMAT-8.1 - Upgrades

`upgradeDocumentFile(file)` and `upgradeTemplateFile(file)` shall bring a stored file, a parsed record (`isStoredFile`), to the current format version, one version step at a time, before it is checked (`isDocumentFile`, `isTemplateFile`) and read (`readDocumentFile`) or validated (`validateTemplateFile`). A file already at the current version shall be given back as it is, and one whose version has no step shall be given back for the check to refuse. Until the freeze there is no step.

Implementation: `src/model/format/format-upgrade.ts`
Verification: `src/model/format/format-upgrade.test.ts`

### DOCE-FORMAT-8.2 - Freeze guard

A test shall record the stored names of both formats, the document's node and mark types with their attributes (`STORED_NODE_TYPES`, `STORED_MARK_TYPES`) and every template setting path (`TEMPLATE_SHAPE`), and, once switched on, compare them with the record committed for the current versions in `test/fixtures/format-versions/`, so a change to a stored name without a version step fails. It is switched off until the freeze. To freeze, set `FROZEN` in the test, run it once to write the record for version 1, and commit the record; to step a version later, add the upgrade step, step the version and commit the new record the test writes beside the old ones.

Implementation: `src/model/format/document-format.ts`, `src/model/format/template-format-shape.ts`
Verification: `src/model/format/format-upgrade.test.ts`

## DOCE-FORMAT-9 - Stored-file readers

A server reads and changes stored documents without the editor's view through the readers in `./document`, which load no DOM. Those that read the "stored JSON" walk the stored nodes alone; the others read the document with the host's schema (`readDocumentFile`) and reuse the editor's own logic, so a server and the editor agree. A reader that writes a document back reads it with `unknown: 'keep'`, so content the schema cannot read is written back as it was stored (DOCE-FORMAT-1.5). Paths name a stored node as `checkStoredIds` does, such as `sections[0].content[2]`.

Each server job that reads or writes document content maps to one reader. The table lists the jobs each reader covers; the host's inventory of its own server code adds a row for each job it finds, by the job, never by the host's names.

| Reader                     | Reads                 | Server job                                                                                                                              |
| -------------------------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `findStoredElement`        | stored JSON           | Look up an element by its id, such as a link, an agent edit, a figure to replace or the text around a thread for an assistant's prompt. |
| `getStoredText`            | schema                | Search projection, summaries and previews, and word-level indexing.                                                                     |
| `listStoredCitations`      | stored JSON           | Citation lists, checks of what a document cites and the inbound "cited by" lists of the documents and records it cites.                 |
| `listStoredEmbeds`         | stored JSON           | The records and data sets a document embeds, for their inbound lists.                                                                   |
| `listStoredTargets`        | schema, template      | Reference pickers and checks of what may be cited.                                                                                      |
| `validateRequiredSections` | stored JSON, template | Checking a document is complete before it moves on.                                                                                     |
| `listStoredThreadAnchors`  | stored JSON           | Comment resolution: which threads still hold text, and what; dropping threads whose text is gone.                                       |
| `updateStoredThreads`      | schema                | Resolving, reopening or removing a thread outside the editor.                                                                           |
| `replaceTemplate`          | schema, template      | Moving documents to another template or revision.                                                                                       |
| `decideStoredSuggestions`  | schema                | Accepting or rejecting suggestions outside the editor, and reading a document with its pending suggestions applied or left out.         |
| `listStoredContributors`   | stored JSON           | Contributor lists, and who changed a document since a version.                                                                          |
| `getAuthoredContent`       | stored JSON           | Review evidence: whether the reviewed content, or a heading's span of it, changed since it was approved.                                |

Jobs on stored documents that other entries cover: agent and assistant edits, and comments anchored on exact text, are `applyStoredEdits`, with `describeDocument` to read what they target (AUTOMATION.md); script runs, signature output and generated content are `runStoredScripts`; comparing two versions is `compareVersions`, and merging a save into the latest one is `mergeDocuments` (SESSION.md), both in `./document`; a shared room's seed and its saved state are `encodeRoomDocument` and `decodeRoomDocument` in `./collab`; imported files are `readDocx` and `composeDocumentFile` in `./import`; print and PDF pages are `printSnapshot`.

### DOCE-FORMAT-9.1 - Element by id

`findStoredElement(file, id)` shall give the element of a stored document with an element id, its path, its section and the id of the element holding it (null at a section's top), or null when none has it. A footnote shall be found by its element id (`elementId`), not its footnote id.

Implementation: `src/document/stored-elements.ts`, `src/document/stored-walk.ts`
Verification: `src/document/stored-elements.test.ts`, `e2e/automation-lab.spec.ts`

### DOCE-FORMAT-9.2 - Document text

`getStoredText(file, schema)` shall give a stored document's text, one line per text block in reading order, each section's footnotes' text after its content: text as it is, including an authored U+FFFC character, a line break as one, and an inline object as the text search reads it as (`shownText`), including the document’s stored value for a fixed variable, or nothing when it shows none. An object's caption, where it shows one, shall be a line before the object's own text, and a linked code block's code a line per line of code, since a reader sees both. It shall read the text with every suggestion accepted, leaving out deleted blocks and inline content. A suggested break removed by acceptance joins a block into its preceding surviving sibling text block, including an empty sibling, as the editor does (DOCE-SUGGESTIONS-2.2). A footnote shall be kept only when a surviving marker cites it. It shall also leave out blocks without text and nodes the schema cannot read.

Implementation: `src/document/stored-text.ts`, `src/document/accepted-text.ts`, `src/engine/search-text.ts`
Verification: `src/document/stored-text.test.ts`, `e2e/automation-lab.spec.ts`

### DOCE-FORMAT-9.3 - Citations

`listStoredCitations(file)` shall list a stored document's citations in reading order, footnotes' where they are cited: each run of inline content one reference mark covers, joined across nodes that other marks part even when the reference attributes have a different key order, with its `target`, its `referenceType` (`internal-heading` when stored at its default), whether it is `broken`, its text, its path, the id of the element holding it and the mark's stored attributes.

Implementation: `src/document/stored-elements.ts`, `src/document/stored-walk.ts`
Verification: `src/document/stored-elements.test.ts`, `e2e/automation-lab.spec.ts`

### DOCE-FORMAT-9.4 - Reference targets

`listStoredTargets(file, { schema, template })` shall list the targets a reference may cite in a stored document, as the editor's reference picker does (`listReferenceTargets`): its headings, figures, tables, code blocks and equations with an element id, by kind and then in reading order, each with its number as the resolved template prints it, its title and its label.

Implementation: `src/document/stored-template.ts`
Verification: `src/document/stored-template.test.ts`, `e2e/automation-lab.spec.ts`

### DOCE-FORMAT-9.5 - Required sections

`validateRequiredSections(file, template)` shall list, in the resolved template's order, each required section a stored document lacks (`missing`) and each required section a writer may edit that it holds with nothing but empty paragraphs (`empty`). A section the writer cannot edit is never reported empty.

Implementation: `src/document/stored-template.ts`
Verification: `src/document/stored-template.test.ts`, `e2e/automation-lab.spec.ts`

### DOCE-FORMAT-9.6 - Thread anchors

`listStoredThreadAnchors(file)` shall list the comment threads a stored document's text is anchored to, in the order they start, one per thread: its state (`resolved` or `deleted` when its comment anchor says so, else `open`), the stored marks that tie it to the text (`comment`, `insertion`, `deletion`, `formatChange`), its text, each run once, joined by spaces, and the ids of the elements holding its runs. Overlapping runs for one thread shall quote their shared text once and retain the entire range covered by either mark.

Implementation: `src/document/stored-elements.ts`, `src/document/stored-walk.ts`
Verification: `src/document/stored-elements.test.ts`, `e2e/automation-lab.spec.ts`

### DOCE-FORMAT-9.7 - Template replacement

`replaceTemplate(file, { schema, template, revision })` shall give a stored document moved to a resolved template, pinned at `revision` (its latest when none is given), with its sections brought in line as the editor does (`syncTemplateSections`, DOCE-SECTIONS-4.2): a section the writer cannot edit takes the template's content, a section of a name the template does not have becomes a plain section with its content, and a missing required section is added where the template places it; and with its internal references rendered again as the template formats them (`refreshReferences`, DOCE-REFERENCES-1.8).

Implementation: `src/document/stored-template.ts`
Verification: `src/document/stored-template.test.ts`, `e2e/automation-lab.spec.ts`

### DOCE-FORMAT-9.8 - Suggestion decisions

`decideStoredSuggestions(file, { schema, decision, ids, threadAuthor })` shall accept or reject a stored document's suggestions, every one or those with the given ids, as the editor decides them (`decideSuggestions`), and give the document with its template pin, the ids it decided, each once, and the other suggestions the decision removed. When nothing changes, it shall give the document back as it was.

Implementation: `src/document/stored-suggestions.ts`
Verification: `src/document/stored-suggestions.test.ts`, `e2e/automation-lab.spec.ts`

### DOCE-FORMAT-9.9 - Embeds

`listStoredEmbeds(file)` shall list a stored document's embeds in reading order: each one's element id, its `kind`, `source`, `snapshot` (null when it records none) and `label`, its path and the id of the element holding it (null at a section's top).

Implementation: `src/document/stored-elements.ts`, `src/document/stored-walk.ts`
Verification: `src/document/stored-elements.test.ts`, `src/session/version-snapshot.test.ts`

### DOCE-FORMAT-9.10 - Contributors

`listStoredContributors(file, { since })` shall list a stored document's writers, each once, in the reading order of what they wrote: the `author` each element records and the `author` each mark on its inline content records, such as a contributor mark or a suggestion. Given an earlier version (`since`), it shall list only an element's author when the element is new, and a mark's writer when the element holding the mark is new or differs from its earlier version.

Implementation: `src/document/stored-contributors.ts`, `src/document/stored-walk.ts`
Verification: `src/document/stored-contributors.test.ts`

### DOCE-FORMAT-9.11 - Thread changes

`updateStoredThreads(file, { schema, changes })` shall mark each named thread's comment anchor open, resolved or deleted, or remove it and leave its text, as the editor does (`setCommentState`, `removeCommentAnchor`), and give the document with its template pin and the threads whose anchor changed, in the order given. A suggestion the thread discusses shall stay as it is. When no anchor changes, it shall give the document back as it was.

Implementation: `src/document/stored-threads.ts`, `src/engine/comments.ts`
Verification: `src/document/stored-threads.test.ts`

### DOCE-FORMAT-9.12 - Authored content

`getAuthoredContent(file, { headings, attrs, leaveOutput })` shall give a stored document's authored content as canonical JSON text, with object keys sorted, that a host hashes, and the heading ids it did not find (`missing`). It shall leave out comment anchors and contributor marks, the attributes that record who wrote (`author`, `aiSession`), which thread discusses a suggestion (`thread`) and when and how a script ran (`renderedAt`, `provenance`, `signatures`), the stored attributes named in `attrs`, such as a host's element state, and the output of each script whose source `leaveOutput` names; text nodes beside one another with the same marks shall read as one. The same projection shall apply to a section’s stored header and footer content. With `headings`, it shall read only the span of each named heading at a section's top that is not the title: from the heading to the next such heading of its level or above, across sections. A named heading inside another requested span is found, and overlapping spans shall be read once.

The default `version: 1` shall keep the original canonical text byte for byte. With `version: 2`, the canonical text shall encode `{version: 2, content, values}`. It includes each fixed variable key referenced by the selected content once, with its stored text or null if missing. Empty text remains distinct from a missing value. Template blocks use their tracked keys or their source tokens. A heading selection excludes page regions, and omitted script output contributes no keys. Unused values and live page counters shall have no effect. Hosts shall establish a new comparison baseline when switching versions and track changes to external resolvers separately.

Implementation: `src/document/authored-content.ts`, `src/session/stored-equality.ts`, `src/model/format/fixed-values.ts`
Verification: `src/document/authored-content.test.ts`

### DOCE-FORMAT-9.13 - Outline

`listStoredOutline(file, { schema, template })` shall list a stored document's headings in reading order as the editor's outline lists them (`listOutline`): each one's element id, level, text and number as the resolved template numbers it (empty without a template), with `span`, the ids of the top-level elements of the span it heads (`findHeadingSectionSpan`), the heading first. A server reads it from the stored file alone, never handing the library editor objects of its own.

Implementation: `src/document/stored-outline.ts`, `src/engine/outline.ts`
Verification: `src/document/stored-outline.test.ts`
