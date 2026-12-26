# Templates

A template sets a document's pages, typography, numbering, footnotes and sections. Templates are stored in the template format (DOCE-FORMAT-2) and merge over the templates they inherit (DOCE-FORMAT-3). The model turns a resolved template's settings into the CSS values and custom properties the document's stylesheet uses, so the editor, a preview and an export lay out the same page. It reads no DOM, so a server resolves the same template. A host serves its own fonts by passing the font stacks it hosts.

## DOCE-TEMPLATES-1 - CSS values

### DOCE-TEMPLATES-1.1 - Pages and lengths

`PAGE_SIZE_DIMENSIONS` shall give the width and height of each ISO A size and US size a template may name. `lengthToCssPx(length)` shall read an absolute length in `px`, `pt`, `pc`, `in`, `mm`, `cm` or `Q` as non-negative CSS pixels, by arithmetic and with no layout, and return null for a relative length or anything that is not a length.

Implementation: `src/model/templates/template-css-values.ts`
Verification: `src/model/templates/template-css-values.test.ts`

### DOCE-TEMPLATES-1.2 - Font stacks

`resolveFontStack(font, fallback, fontStacks)` shall write a template font as a font stack that is safe inside a style element: quotes, braces, angle brackets, semicolons and control characters removed, generic families in lower case, bare identifiers unquoted and other names quoted, or the fallback when it names none. A family the host serves shall be written as the stack `fontStacks` names for it.

Implementation: `src/model/templates/template-css-values.ts`
Verification: `src/model/templates/template-css-values.test.ts`

## DOCE-TEMPLATES-2 - Scopes

### DOCE-TEMPLATES-2.1 - Base template

`BASE_TEMPLATE`, whose id is `BASE_TEMPLATE_ID`, shall be a valid template that sets every page and style setting a document needs: portrait A4 pages with 25.4mm margins, paragraph, title and heading styles, numbering for headings and captioned objects, paragraph numbering defined but switched off (`enabled: false`), and list, table, figure, code block, equation, contents, footnote and change bar settings. A host stores it, or a base of its own, as the base template every template inherits (DOCE-FORMAT-3.2).

Implementation: `src/model/templates/base-template.ts`
Verification: `src/model/templates/template-scopes.test.ts`

### DOCE-TEMPLATES-2.2 - Numbering restarts

Heading and paragraph counters shall restart where a template section starts when it sets `restartNumbering`, or, without it, when the section sets its own paragraph or heading styles (`hasNumberingRestart`).

Implementation: `src/model/templates/template-scopes.ts`
Verification: `src/model/templates/template-scopes.test.ts`

### DOCE-TEMPLATES-2.3 - Page region spacing

`resolveRegionSpacing(template, section, region)` shall give the space between a section's page header or footer and its content, in CSS pixels, from the region the section uses (DOCE-FORMAT-3.4), or null when it sets none or sets a length that is not absolute, such as `0.5em`, which page geometry does not read (DOCE-FORMAT-2.2).

Implementation: `src/model/templates/template-scopes.ts`
Verification: `src/model/templates/template-scopes.test.ts`

### DOCE-TEMPLATES-2.4 - A default for every setting

`BASE_TEMPLATE` shall set every setting of the template format (`TEMPLATE_SHAPE`) apart from sections, extensions and a reviewed list of settings left unset on purpose, each because it follows another setting or is a template's own choice; a test shall hold the list to the format, so a new setting gets a default or a reviewed reason. Its contents leader shall keep 3pt before and after the leader.

Implementation: `src/model/templates/base-template.ts`
Verification: `test/fixtures/templates/template-fixtures.test.ts`

### DOCE-TEMPLATES-2.5 - Page region height

`getTemplateProperties` shall write the height a scope's page header or footer fixes (`height`, from the region the section uses, DOCE-FORMAT-3.4), in CSS pixels, as `--doc-page-header-height` and `--doc-page-footer-height`, an explicit zero included, and, for the document's scope, leave it out when none is set (a section's scope sets it always, DOCE-TEMPLATES-2.6). The reference stylesheet shall keep a region at least that tall, even when empty, so the pages' text starts at the same place on every page and the pages lay out with the room it takes. For a page of a known size, it shall write a third of the height between the page's top and bottom margins (`regionMaxHeight`) as `--doc-page-region-max-height`, and the reference stylesheet shall keep a header's and a footer's content no taller than that, cutting off what is beyond it, unless the region's own height is more, as the engine lays it out (DOCE-PAGINATION-11.10).

Implementation: `src/model/templates/template-scopes.ts`, `src/model/templates/template-properties.ts`, `labs/reference/document.css`
Verification: `src/model/templates/template-scopes.test.ts`, `src/model/templates/template-properties.test.ts`, `e2e/page-regions.spec.ts`

### DOCE-TEMPLATES-2.6 - A section's page regions

`getTemplateProperties` shall set, on a section's scope, every number of its page header and footer: the space to the content (`--doc-page-header-content-gap`, `--doc-page-footer-content-gap`) and the height (DOCE-TEMPLATES-2.5), each as the layout engine plans it, `0px` where the region the section uses sets none or a length that is not absolute, so a section's page, drawn inside the document's scope, never takes a number of the document's regions that its plan does not. A section's own header with a space of `0.5em` under a document header with `8pt` shall be planned and drawn with no space below it, as shall a child template's `em` length over its parent's.

Implementation: `src/model/templates/template-properties.ts`, `src/model/templates/template-scopes.ts`
Verification: `src/layout-engine/blocks/metrics.test.ts`, `e2e/region-geometry.spec.ts`

## DOCE-TEMPLATES-3 - Footnotes and captions

### DOCE-TEMPLATES-3.1 - Footnote settings

`resolveFootnoteSettings(template, section)` shall merge a section's footnote settings over the template's, with defaults for what neither sets: numbering through the document, no suffix, a 1px separator line, 12pt spacing to the content and 6pt between entries. The numbering shall be the template's alone.

Implementation: `src/model/templates/template-scopes.ts`
Verification: `src/model/templates/template-scopes.test.ts`

### DOCE-TEMPLATES-3.2 - Footnote properties

`buildFootnoteCssVarEntries(settings, fontStacks)` shall set the `--doc-footnote-*` custom properties of the suffix (an escaped CSS string), the separator's thickness (`0px` when it is switched off) and color, the spacings, and the marker and text typography, each with its default, which a value that is not of its setting's kind (DOCE-TEMPLATES-5.2) takes too.

Implementation: `src/model/templates/template-scopes.ts`, `src/model/templates/template-property-values.ts`
Verification: `src/model/templates/template-scopes.test.ts`

### DOCE-TEMPLATES-3.3 - Caption properties

`buildCaptionCssVarEntries(styles, fontStacks)` shall set the caption label and text font family, size, weight and style of tables, figures and code blocks (`--doc-<kind>-caption-<label|text>-font-*`, kind `table`, `figure` or `code`) the table caption alignment (`--doc-table-caption-text-align`), and the text after the caption of a later part of a split object (`--doc-<kind>-caption-continued`, as CSS content, without a leading dash). An unset value, or one that is not of its setting's kind (DOCE-TEMPLATES-5.2), shall be null, so a section inherits the document's and a caption falls back from label to text to paragraph.

Implementation: `src/model/templates/template-scopes.ts`, `src/model/templates/template-property-values.ts`
Verification: `src/model/templates/template-scopes.test.ts`, `e2e/template-content.spec.ts`

## DOCE-TEMPLATES-4 - Sections

### DOCE-TEMPLATES-4.1 - Section names

`findTemplateSection(template, name)` shall find a template's section by its name.

Implementation: `src/model/templates/template-sections.ts`
Verification: `src/model/templates/template-sections.test.ts`

### DOCE-TEMPLATES-4.2 - Required sections

`listRequiredTemplateSections(template)` shall list the sections every document of the template has, in order.

Implementation: `src/model/templates/template-sections.ts`
Verification: `src/model/templates/template-sections.test.ts`

## DOCE-TEMPLATES-5 - Template properties

### DOCE-TEMPLATES-5.1 - Page metrics

`getTemplatePageMetrics(template, section)` shall give a scope's page width, height and margins in CSS pixels, with width and height swapped for a landscape page. A section's page settings shall apply over the template's, and an unknown page size shall measure nothing.

Implementation: `src/model/templates/template-properties.ts`
Verification: `src/model/templates/template-properties.test.ts`

### DOCE-TEMPLATES-5.2 - Style properties

`getTemplateProperties(template, { section, fontStacks })` shall write a scope's page size and margins, with explicitly set margins applied even without a fixed page size, its text styles (font, size, weight, style, decoration, color, line height, alignment and spacing), its list, table, code block and contents settings (DOCE-TEMPLATES-10.5), its captions and its footnotes as `--doc-*` custom properties. A setting no scope sets shall be left out, so the stylesheet's fallback applies. The properties are joined into `style` attributes and a style element, and a template a host loads may not have been validated, so a value that is not of its setting's kind, as validation knows it (DOCE-FORMAT-2.2: a length, a color, a font weight, a line height, an alignment), shall be left out too, and text that is not such a value never reaches a style. The paragraph's size shall be written in pixels, a relative size resolved once against 12px (`rem` against 16px). The reference stylesheet's page content shall take the paragraph's font family, size and line height, and a caption line the paragraph's font at its line height, upright, so other styles' relative sizes and a caption's unset fonts resolve against the paragraph's, not the interface font around the pages, in both text layout modes, as the text layout engine lays them out (DOCE-PAGINATION-9.2).

Implementation: `src/model/templates/template-properties.ts`, `src/model/templates/template-text-properties.ts`, `src/model/templates/template-property-values.ts`, `labs/reference/document.css`
Verification: `src/model/templates/template-properties.test.ts`, `e2e/template-workspace.spec.ts`, `e2e/template-relative-sizes.spec.ts`

### DOCE-TEMPLATES-5.3 - Numbering properties

`getTemplateProperties` shall write each heading level's numbering as CSS counter content with an enabled flag, each figure, table, code block and equation number as counter content, and, for each heading level that restarts object numbers, the counters it sets (`--doc-h<level>-counter-set-extra`). An equation's number shall sit inside its wrapper once. The first and last Unicode characters enclose the number, and a single character precedes it.

Implementation: `src/model/templates/template-properties.ts`
Verification: `src/model/templates/template-properties.test.ts`

### DOCE-TEMPLATES-5.4 - Section scopes

`getTemplateProperties` with a section shall apply the section's styles, page and footnote settings over the template's, so a host sets them on that section.

Implementation: `src/model/templates/template-properties.ts`
Verification: `src/model/templates/template-properties.test.ts`, `e2e/template-content.spec.ts`, `e2e/host-services.spec.ts`

### DOCE-TEMPLATES-5.5 - Styled pages

A document whose root carries a template's properties, styled by the reference stylesheet, shall show pages of the template's size whose content fits inside its margins, with headings numbered in the template's format.

Implementation: `labs/reference/document.css`, `labs/src/templates.lab.ts`
Verification: `e2e/templates.spec.ts`

### DOCE-TEMPLATES-5.6 - Switching templates

Setting another template's properties and refreshing the pagination with `remeasure` shall restyle the document and lay it out again on pages of the new template's size.

Implementation: `labs/src/templates.lab.ts`
Verification: `e2e/templates.spec.ts`

### DOCE-TEMPLATES-5.7 - Root templates

A template resolved without a base template (`baseTemplateId: null`) shall set only what it sets: a blank heading numbering shall number nothing, and pixel margins shall be written as they are.

Implementation: `src/model/templates/template-properties.ts`, `src/model/format/template-format-resolve.ts`
Verification: `src/model/templates/template-properties.test.ts`

### DOCE-TEMPLATES-5.8 - Change bar properties

`getTemplateProperties` for the document shall write the template's change bars: each kind's color (`--doc-change-bar-<insertions|deletions|modifications|formatting>-color`), transparent for a disabled kind and left out when it is not a color, their width, and `--doc-change-bar-left` and `--doc-change-bar-right`, one placing a bar its offset outside a block on the template's side and the other `auto`. A section scope shall write none.

Implementation: `src/model/templates/template-properties.ts`
Verification: `src/model/templates/template-properties.test.ts`, `e2e/template-workspace.spec.ts`

### DOCE-TEMPLATES-5.9 - A section's change bars

A template section may set its own change bars (`changeBars`): `getTemplateProperties` for its scope shall write them over the document's, merged setting by setting by the inheritance rule (DOCE-FORMAT-3.1), as a section's other settings are, so a section that sets only a kind's color keeps whether the document shows the kind, and the section's pages take them, and write none for a section without, which inherits the document's. The template editor edits them in a section's scope.

Implementation: `src/model/templates/template-properties.ts`, `src/model/format/template-format-shape.ts`, `src/components/template-editor/template-scope.tsx`
Verification: `src/model/templates/template-properties.test.ts`

## DOCE-TEMPLATES-6 - Page regions

### DOCE-TEMPLATES-6.1 - Header and footer content

`setPageRegions(tr, template, { editable, edits })` shall set every page's header and footer to its section's template region (DOCE-TEMPLATES-2.3 scopes: a section's own region, or the template's when it has none or inherits), or to the edit standing over it (DOCE-SECTIONS-5.1), read-only unless `editable`. A stored document shall never hold them. Setting regions that a document already holds shall change nothing. A region shall keep what it holds when it cannot hold its content, which cannot be read or which a page header or footer does not allow, such as a column layout (DOCE-FORMAT-2.4 reports it for a template): the regions are set in a transaction of their own, where a refusal would stop every edit. Explicit body-only blocks and footnote markers are omitted from the displayed region, leaving the surrounding stored content for its author to correct (DOCE-FORMAT-2.4).

Implementation: `src/model/templates/page-regions.ts`, `src/model/format/document-format-convert.ts`
Verification: `src/model/templates/page-regions.test.ts`

### DOCE-TEMPLATES-6.2 - A document section's own regions

A document section's own page header and footer (DOCE-FORMAT-1.6) shall apply over its template section's region by the same field-by-field rule (DOCE-FORMAT-3.4). Each section uses its own content, minimum height and gap where it sets them, including zero, and inherits settings it leaves unset. Asking to inherit the region uses the template’s entire region. The editor, viewer and print shall draw the effective geometry on each section, including one without a named template scope or one using the same scope as another section.

Implementation: `src/model/templates/section-region-overrides.ts`, `src/pagination/layout-scope.ts`, `src/engine/document-sections.ts`, `src/document/print-section-properties.ts`, `src/model/templates/page-regions.ts`
Verification: `src/pagination/layout-document.test.ts`, `src/document/print.test.ts`, `e2e/region-geometry.spec.ts`, `src/model/templates/page-regions.test.ts`

## DOCE-TEMPLATES-7 - Custom styles

### DOCE-TEMPLATES-7.1 - Applying a custom style

A template's custom styles (`styles.custom`, by name, `listCustomStyleNames`) shall apply to paragraphs and headings by name (`setCustomStyle`, `findCustomStyleAt`), kept as the block's style; `createCustomStyles({ template })`, which the editing plugins install when given the template, gives each block in a style the style's values from its section's template or the document's (`getCustomStyleProperties`, `--doc-custom-*`, with `data-custom-style`), in every view, again when the template changes. A built-in text style takes a block out of its custom style. A paragraph's custom style keeps its font, size, weight, slant, colour, line height and alignment wherever the paragraph is; its spacing applies where a paragraph's own spacing does, so a paragraph in a list item or a table cell has none and one at an edge of a page, a region or a column has none there (DOCE-PAGINATION-2.2), as the layout engine lays it out. While the editor edits a template's own content (`onRegionChange` or `onTemplatePartChange`), the toolbar's text style field and the slash menu offer the custom styles after the built-in ones; a document's authors are offered the built-in styles only, and a block keeps the custom style it has. A block's style shall read from markup, and be written, as its `class` only when the class is one name a custom style may have (`CUSTOM_STYLE_NAME`): any other class, such as those markup pasted from a page carries, is not kept and not written, so a host's stylesheet never acts on it.

Implementation: `src/engine/custom-styles.ts`, `src/model/schema/core-nodes.ts`, `src/model/templates/template-text-properties.ts`, `src/components/document-editor/toolbar-controls.tsx`
Verification: `src/engine/custom-styles.test.ts`, `src/model/schema/core-nodes.test.ts`, `e2e/template-editor.spec.ts`

## DOCE-TEMPLATES-8 - Template content

### DOCE-TEMPLATES-8.1 - Tokens

A template's content (a section's starting content, its headers and footers) shall be read with each `{{key}}` token in its text a live variable of that key (DOCE-PAGINATION-8.3). A paragraph in a section's starting content that is only a list token shall read as a list of contents of its kind (`readTemplateContent`); drift is judged on content read so. A paragraph in a header or footer consisting only of a built-in list token is kept as text and reported as a template problem (DOCE-FORMAT-2.4). The list tokens are `table_of_contents`, `list_of_figures`, `list_of_tables`, `list_of_code`, `list_of_equations`, `list_of_references` and `list_of_abbreviations` (`CONTENTS_TOKENS`), or the tokens a host gives in their place (`contentsTokens`, token to kind), such as for its own kinds of list. `{{key}}` is the only token form: other bracketings stay text. A token shall be read so only where its parent may hold what it stands for: in a code block or in math, which hold text only, it stays text, and a list token where no list of contents may stand, such as the first paragraph of a list item, is read as any other token, so content read from a template is always valid. A variable expanded from marked text shall keep the token’s marks. Only a text node can be a list token; the same characters in an inline equation stay math.

Implementation: `src/model/templates/template-content.ts`, `src/model/templates/page-regions.ts`, `src/engine/document-sections.ts`, `src/engine/template-sync.ts`
Verification: `src/model/templates/template-content.test.ts`

### DOCE-TEMPLATES-8.2 - Previewing a template

`createTemplatePreview(template, text)` shall give a document, never stored, that shows what a resolved template looks like: its name as the title, a table of contents, every heading level with text, a footnote, a bulleted and a numbered list, a captioned table and code block and an equation, a paragraph in each custom style, then each template section with the content it starts with, else its placeholder, else its label and text.

Implementation: `src/model/templates/template-preview.ts`
Verification: `src/model/templates/template-preview.test.ts`, `e2e/template-editor.spec.ts`

### DOCE-TEMPLATES-8.3 - Typed tokens

`createVariableTokens()` shall turn a `{{key}}` token a writer types into a live variable of that key as soon as its closing braces are typed, wherever the schema allows a variable. Text in code, other bracketings and an unclosed token shall stay as typed. The change shall carry the text it typed (`TYPED_TEXT`), so `createTypedAsWritten` gives it as typed for a writer whose variable cannot be kept: a suggestion cannot hold a variable, so a suggester keeps the token as suggested text (DOCE-EDITING-6.6). The variable keeps the marks of its token. Inline code stays literal and prose entered in the same input event before the token is preserved.

Implementation: `src/engine/variable-tokens.ts`, `src/engine/typing-rules.ts`, `src/engine/typed-as-written.ts`
Verification: `src/engine/variable-tokens.test.ts`

### DOCE-TEMPLATES-8.4 - Variable catalog

`createVariableCatalog(label, host)` shall list the variables a writer may insert: the editor's own (`EDITOR_VARIABLES`: `page.current`, `page.total` and `date.current`), each named by `label`, then the host's (`catalog` of its `variables` adapter, DOCE-HOST-1.12) in its order, leaving out a key listed before.

Implementation: `src/engine/template-variables.ts`
Verification: `src/engine/template-variables.test.ts`

### DOCE-TEMPLATES-8.5 - Inserting a variable

`insertVariable(key)` shall put a live variable of the key in place of the selection, the caret after it, and refuse a key a `{{key}}` token cannot hold, a selection in code or across blocks, and a place the schema allows no variable. The toolbar's variable menu (`variable`, in the insert group, so also in the menubar's Insert menu) shall list the catalog, labelled by `editorVariables` and the host, grouped by the namespace before the first dot of each key under its name, each entry showing its raw `{{key}}` token and inserting its variable, while the host lists variables or the template's content is edited in place (`onRegionChange`), and the document is editable.

Implementation: `src/engine/template-variables.ts`, `src/components/document-editor/variable-menu.ts`, `src/components/document-editor/insert-controls.tsx`
Verification: `src/engine/template-variables.test.ts`, `src/components/document-editor/variable-menu.test.tsx`, `e2e/template-content.spec.ts`

### DOCE-TEMPLATES-8.6 - A preview in parts

`createTemplatePreview(template, text, { parts: true })` shall show each template section as two sections of its name, its starting content and then its placeholder, each an empty paragraph while the template has none, for editing them in place (DOCE-SECTIONS-5.2), and with `scope` a section's name only that section's two parts followed by the sample in a third section of its name; `listTemplatePartSections(doc)` shall list them, the first section of a name its content and the second its placeholder. `withTemplatePart(template, change, resolved)` shall write a part into the template's section of that name, leaving the part out when it is one empty paragraph, a template that inherits its sections taking the resolved ones as its own first, and leave a template without that section as it is. `withEditableSections(template)` shall give the template with no section locked (`editable` left out), for the editing plugins and the editor over such a preview, so a section the template locks in documents is edited there too.

Implementation: `src/model/templates/template-preview.ts`
Verification: `src/model/templates/template-preview.test.ts`

### DOCE-TEMPLATES-8.7 - Token text on open

`repairVariableTokens(state)` shall give the change that turns each `{{key}}` token a document holds as text into a live variable of that key, wherever its block may hold one and outside code, as typing it does (DOCE-TEMPLATES-8.3), out of the undo history and marked `VARIABLE_TOKENS_REPAIR`, and null when the document holds none. The variables it makes get element ids in the same change. With `repairVariableTokens`, the document editor shall run it on each document it is given while it is editable, never into a view already destroyed, and `getContentChangeCause` counts it as a repair. Repair preserves the token’s marks. Tokens in inline code, code blocks and pending inserted or deleted text stay literal when a document reopens.

Implementation: `src/engine/variable-tokens.ts`, `src/components/document-editor/use-host-events.ts`
Verification: `src/engine/variable-tokens.test.ts`, `src/components/document-editor/document-editor.test.tsx`

### DOCE-TEMPLATES-8.8 - The preview's samples

The preview document (DOCE-TEMPLATES-8.2) shall also hold a bulleted and a numbered list of three items, each with two items under it and each of those with one under it, a captioned figure, a second footnote, a table and a code block long enough to continue on the next page (their continued captions and repeated header row), and a paragraph per kind of change; `createPreviousTemplatePreview(preview, text)` shall give the older version of the sample in the preview as shown, including when the sample is scoped to a named section, its other blocks and element ids the same, which the preview compared with (DOCE-VERSIONS-2.3) shows as an insertion, a deletion, a modification and a formatting change, each marked by its kind.

Implementation: `src/model/templates/template-preview-samples.ts`, `src/model/templates/template-preview.ts`
Verification: `src/model/templates/template-preview.test.ts`, `src/engine/version-compare.test.ts`

### DOCE-TEMPLATES-8.9 - Script previews in a template

While a template's content is edited in place (DOCE-SECTIONS-5.2) beside a runner (the host's `scripts`), each script block of its starting content or placeholder that holds no output shall show what its script produces: `createTemplateScriptPreviews({ runner, enabled })`, which the editor's layout installs while it hands on template part changes, runs each script once with the purpose `preview` against the template's preview, and draws its output after the block's start as view-only markup (`de-script-preview`, the block marked `data-script-preview`) that is never part of the document, its changes or its undo history. A preview is kept by its script for the runner, so showing the template again, such as after the editor remounts, runs no script whose source did not change, and a changed script runs again. Such a block shows no message that its script produced nothing (DOCE-OBJECTS-4.3), and a failed or empty run shows no preview. The template workspace's own preview (DOCE-TEMPLATE-EDITOR-3.16) previews them with the host's `scripts`, in the `host` given to `TemplateWorkspace`.

Implementation: `src/engine/template-script-previews.ts`, `src/components/document-editor/layout-own-plugins.ts`, `src/components/document-editor/writing-decorations.ts`, `src/components/template-workspace/template-preview-editor.tsx`
Verification: `src/engine/template-script-previews.test.ts`, `e2e/template-content.spec.ts`, `src/components/template-workspace/template-preview-editor.test.tsx`

### DOCE-TEMPLATES-8.10 - Templates keep scripts without output

A part of a template's section that is edited in place shall be handed on with each script block's output, and what its run recorded (`renderedAt`, `provenance`, `signatures`), left out (`withoutScriptOutput`), so the template keeps the script alone and a document made from it runs its scripts itself.

Implementation: `src/engine/template-script-previews.ts`, `src/engine/template-content-editing.ts`
Verification: `src/engine/template-script-previews.test.ts`, `e2e/template-content.spec.ts`

## DOCE-TEMPLATES-9 - Template blocks

### DOCE-TEMPLATES-9.1 - Rendering a template block

`createDynamicTemplates({ enabled, onUnsettled })` shall keep in each template block (`dynamic_template`), as its own blocks, its markup rendered with each `{{key}}` token in its text replaced by the text the document stores for the variable (DOCE-FORMAT-1.7), `date.current` among them, so the pages lay out and split stored content like any other, and nothing is asked of the host, the clock or the browser as they do. An editor where `enabled` gives true (one that edits directly, not one that reads or suggests) shall render each block whose blocks differ from what it renders, identity aside, after any change that sets the stored texts or adds or changes a template block or its blocks, the writer's own or not (another writer's, a server's write such as `updateRoomDocument`, a replayed draft), and once its view opens on a document, such as one composed from a template whose texts it already stores, whose blocks hold anything else; never for the writer's own typing. Every render is a derived change (`markDerived`), out of the undo history and, in a room, sent under the sync plugin's derived origin, on nobody's undo stack (DOCE-COLLAB-2.2), so an undo, the editor's or a room's, takes back the change and the block renders again, and no writer is credited with what it renders; the rendered blocks take the ids the block's own id, its markup and the texts it shows and their places make, the same for every editor, and no author. A render only deletes, or inserts into a block that holds nothing, so renders meet whole in a room: a block that holds what it renders whole beside other blocks, as two editors who rendered at once leave it, shall only have the other blocks deleted; a block that holds anything else shall have its blocks deleted and what it renders inserted after, in a change of its own once it holds nothing, the writer's own render too; and a block that holds nothing is always filled. Editors who answer at once delete the same blocks and insert whole ones, and the room settles on one copy with whoever is in it, telling nobody. A block that holds a render of the same markup and texts other than this editor's, as an editor that reads the markup otherwise makes (a block with an id those make, with other content or not in this editor's render), is another editor's disagreement: an editor shall delete such a render once for the same markup and texts, and after that leave what the room holds and tell `onUnsettled` once for that block and those texts, so two such editors settle on one of their renders and the block never stays empty. A reader sees what the room holds. A render that changes nothing is no edit (`renderTemplateBlocks(tr, document)` gives false). A writer's own change inside what a block holds shall be refused before it is sent, the block shown as one the writer cannot edit inside; Backspace and Delete beside it select it whole (DOCE-EDITING-2.7). `DocumentEditor` installs it, enabled while the writer edits directly, counting `onUnsettled` in the host's telemetry (DOCE-EDITOR-6.6), and stores the texts its blocks show as edits (DOCE-PAGINATION-8.4, 8.8).

The paged projection shall split rendered children across sheets as it does a quote. Rejoining shall retain a single source block with the same id and children in their original order.

Implementation: `src/engine/dynamic-templates.ts`, `src/engine/template-block-render.ts`, `src/engine/document-values.ts`, `src/model/pagination/page-layout.ts`, `src/model/pagination/fragments.ts`
Verification: `src/engine/dynamic-templates.test.ts`, `src/collab/template-blocks-room.test.ts`, `src/collab/room-change-guard-security.test.ts`, `src/model/pagination/container-split.test.ts`

### DOCE-TEMPLATES-9.2 - Safe markup

A template block's markup shall be read in an inert document and then as the schema reads markup (`renderTemplateBlock`, `src/engine/template-block-render.ts`), so only the document's own nodes and attributes render and no script, handler or frame in it runs or loads; values shall be inserted as text, never as markup.

Implementation: `src/engine/template-block-render.ts`
Verification: `src/engine/dynamic-templates.test.ts`

### DOCE-TEMPLATES-9.3 - Tracked keys

A template block shall track the keys it names (`trackedKeys`, separated by commas or spaces), else the keys of the tokens in its markup (`listTemplateBlockKeys`).

Implementation: `src/engine/template-block-render.ts`
Verification: `src/engine/dynamic-templates.test.ts`

## DOCE-TEMPLATES-10 - Template settings

### DOCE-TEMPLATES-10.1 - Numbering formats

`validateTemplateFile` shall accept a numbering format (`isNumberingFormat`) of up to six levels, each `1`, `a`, `A`, `i` or `I` followed by its separators (`.`, `-`, `:`, `_`, `/`, `)` and space), or an empty format, wherever a heading, paragraph, paragraph level, list or object sets one, and report any other value. A numbering `enabled` setting shall be true or false.

Implementation: `src/model/format/template-format-validate.ts`, `src/model/format/template-format-shape.ts`
Verification: `src/model/format/template-format.test.ts`

### DOCE-TEMPLATES-10.2 - Bullets

A list's `bullet` shall be a marker keyword (`disc`, `circle`, `square`, `none`) or up to 8 characters of text without control or formatting characters (`isTemplateBullet`), and `validateTemplateFile` shall report any other. `getTemplateProperties` shall write a keyword as the list style and text as an escaped CSS string followed by a space (DOCE-NUMBERING-2.4), so a bullet can never close the style element.

Implementation: `src/model/format/template-format-validate.ts`, `src/model/templates/template-text-properties.ts`, `src/components/template-editor/template-settings.ts`
Verification: `src/model/format/template-format.test.ts`, `src/model/templates/template-properties.test.ts`, `e2e/template-workspace.spec.ts`

### DOCE-TEMPLATES-10.3 - Custom style names

A custom style's name shall start with a letter, then up to 15 letters, digits, underscores or hyphens (`CUSTOM_STYLE_NAME`). `validateTemplateFile` shall report each custom style of the template's or a section's styles named otherwise. The template editor shall rename a style only to such a name without a hyphen (DOCE-TEMPLATE-EDITOR-1.10).

Implementation: `src/model/format/template-format-validate.ts`, `src/components/template-editor/custom-style-names.ts`
Verification: `src/model/format/template-format.test.ts`

### DOCE-TEMPLATES-10.4 - Lists of contents per kind

A template's contents settings shall hold the lists' title and entry fonts, padding (left and right), spacing (top and bottom), a `leader` (`{ character, spacing, gapBefore, gapAfter, weight, italic }`: the character, the space between its characters, the space from the entry's text to the leader and from the leader to the page number, and its style), `levels` with their own size, weight, slant, indentation, spacing and leader, and `kinds`: each kind of list's own settings of the same shape, with its `customTitle`, by the kind's key (`toc`, `figures` and the host's kinds). `resolveContentsList(contents, kind)` shall resolve the kind's own settings over the lists', levels merging by index and property, and give the kind its custom title, or null, its title and entry fonts, padding and spacing, and its six levels, each with its leader over the list's leader; an empty character shall draw no leader and none set shall draw `.`. A list of contents (DOCE-CONTENTS-2.1) shall show the template's title for its kind over the editor's label and draw each entry's leader with its level's character.

Implementation: `src/model/templates/template-settings.ts`, `src/model/format/template-format.ts`, `src/engine/contents.ts`
Verification: `src/model/templates/template-settings.test.ts`, `src/engine/contents.test.ts`

### DOCE-TEMPLATES-10.5 - Contents properties and list numbers

`getContentsListProperties(list, fontStacks)` shall write a kind's resolved settings as the custom properties its list carries: the title's and entries' type (`--doc-contents-title-*`, `--doc-contents-entry-*`), padding (`--doc-contents-padding-left`, `-right`) and spacing (`--doc-contents-margin-top`, `-bottom`); and for each level, the properties its rows carry: its type (`--doc-contents-level-font-size`, `-font-weight`, `-font-style` and the entries' others), indentation, spacing (`--doc-contents-level-indentation`, `-margin-top`, `-margin-bottom`) and its leader's spacing, gaps and style (`--doc-contents-level-leader-spacing`, `-gap-before`, `-gap-after`, `-font-weight`, `-font-style`). A value not of its setting's kind shall be left out, as `getTemplateProperties` leaves it out. A numbered list's counter content (`--doc-ol-counter-content`) shall print its `prefix`, its number in its format's first level, the level's separator and its `suffix`, each escaped.

Implementation: `src/model/templates/template-text-properties.ts`, `src/engine/contents.ts`
Verification: `src/model/templates/template-settings.test.ts`, `src/model/templates/template-properties.test.ts`, `e2e/template-workspace.spec.ts`

### DOCE-TEMPLATES-10.6 - Extension records

A host shall keep a keyed collection in `extensions` as a record, so a template inherits and overrides it entry by entry. `getExtensionRecord(template, name)` shall read such a record after inheritance, leaving out each entry set to `false`, which removes the entry a template inherits as null inherits it, and give an empty record for a missing or non-record value.

Implementation: `src/model/templates/template-settings.ts`
Verification: `src/model/format/template-format-resolve.test.ts`

### DOCE-TEMPLATES-10.7 - Missing settings

`listMissingTemplateSettings(template, base)` shall list, by path such as `styles.heading1.size`, each setting a full template sets (the base template's, or the host's `base`, apart from its identity and sections) that the template leaves absent or null, a list missing nothing past its own last entry, so a host can tell what a root template (DOCE-TEMPLATES-5.7) leaves to the stylesheet. A template resolved over the base shall miss none.

Implementation: `src/model/templates/template-settings.ts`
Verification: `src/model/format/template-format-resolve.test.ts`

### DOCE-TEMPLATES-10.8 - Template fixtures

The generic templates in `test/fixtures/templates/` shall be valid, resolve over the base template with no setting missing, give each scope its custom properties, and between them set every setting `TEMPLATE_SHAPE` knows.

Implementation: `test/fixtures/templates/`
Verification: `test/fixtures/templates/template-fixtures.test.ts`

### DOCE-TEMPLATES-10.9 - Template images

`validateTemplateFile` shall report each image in a template's or its sections' headers, footers, content and placeholders that is stored by an address or names no asset (`listTemplateImageErrors`, DOCE-SCHEMA-3.3), once the template's settings are of the right shape.

Implementation: `src/model/format/template-format-validate.ts`
Verification: `src/model/format/template-format.test.ts`

### DOCE-TEMPLATES-10.10 - List numbers follow heading 1

An ordered list whose style sets no numbering format of its own shall be numbered with the first level of heading 1's format, and with `1.` when that sets none either (`--doc-ol-counter-content`).

Implementation: `src/model/templates/template-text-properties.ts`
Verification: `src/model/templates/template-properties.test.ts`

### DOCE-TEMPLATES-10.11 - Type for each kind and level

Each kind of list shall have its own title and entry type, padding, spacing and leader over every list's, and each level its own size, weight and slant over the entries' type, so a table of contents can set heading 1 entries larger and bold; an explicit weight of 400 or an upright slant shall reset the emphasis a level would otherwise inherit. `BASE_TEMPLATE` shall indent each level 12pt past the one above it, so the levels of a table of contents show nested.

Implementation: `src/model/templates/template-settings.ts`, `src/model/templates/base-template.ts`, `labs/reference/document.css`
Verification: `src/model/templates/template-settings.test.ts`, `e2e/contents.spec.ts`

### DOCE-TEMPLATES-10.12 - References as links or plain text

`getTemplateProperties` shall write, for each reference format key the template shows as plain text (`references.links` false), `--doc-reference-<key>-decoration`, `--doc-reference-<key>-color` and `--doc-reference-<key>-background`; a key it shows as a link, the default, sets none, and an unset key inherits the parent's setting (DOCE-FORMAT-3.1). The reference stylesheet shall show a reference as a link, underlined in the link color, and a plain one in the surrounding text's color without an underline and with a light highlight that does not print; both take the link pointer, and changing the setting restyles every reference of the key without editing the document.

Implementation: `src/model/templates/template-properties.ts`, `labs/reference/document.css`
Verification: `src/model/templates/template-properties.test.ts`

## DOCE-TEMPLATES-11 - Template pinning

### DOCE-TEMPLATES-11.1 - Pinned revisions

A stored document's `template` shall be a `TemplatePin`: the template's `id` and, optionally, the host's `revision` of it. A concrete revision pins the leaf template; an omitted revision requests the latest when loaded. Snapshot-backed history renders with its fully resolved capture (DOCE-VERSIONS-5.5), while content-only legacy history resolves the stored pin with ordinary live semantics. `writeDocumentFile(doc, { template })` shall write the pin as given, and `readDocumentFile` shall refuse a pin that is not an id with an optional text revision with a `DocumentFormatError` at `template`.

Implementation: `src/model/format/template-format.ts`, `src/model/format/document-format.ts`, `src/model/format/document-format-convert.ts`
Verification: `src/model/format/document-format.test.ts`, `test/fixtures/documents/regression-set.test.ts`

### DOCE-TEMPLATES-11.2 - Loading a pinned revision

`templates.load(id, { revision, signal })` shall give that revision of the stored template, or the latest without one, and a `not-found` error for a revision the store does not hold. The in-memory host shall keep each template it is given again under the same id as its next revision. Ordinary document loading keeps this latest-resolution behavior for unversioned pins and inherited parents. Snapshot-capable document history instead captures the fully resolved template result at revision recording (DOCE-VERSIONS-5.5), so later leaf, parent or base changes cannot alter historical presentation.

Implementation: `src/host/adapters.ts`, `src/host/memory-host.ts`
Verification: `src/host/memory-host.test.ts`
