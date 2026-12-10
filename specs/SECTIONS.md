# Sections

A document is a run of sections (`page_section`). A section may name one of its template's sections, whose settings apply over the template's in that section: its page size and margins, its styles and numbering, its header, footer and footnote settings (DOCE-TEMPLATES-5.4). A section starts on a new page, and within a section a page break (`page_break`) ends the page it is on (DOCE-PAGINATION-2). Sections are stored in the document (DOCE-FORMAT); a section's template values are view content and are never stored.

## DOCE-SECTIONS-1 - Section scopes

### DOCE-SECTIONS-1.1 - Section values

`createDocumentSections({ template })` shall give a plugin that sets, on each section naming a template section, that scope's template properties (the `--doc-*` values of DOCE-TEMPLATES-5) as its `style`, `data-numbering="restart"` where the section restarts numbering (DOCE-TEMPLATES-2.2), and `contenteditable="false"` where the template section is not editable. A section naming no template section, or one the template lacks, shall take the document's values. The editor shall set the values again when the template changes; the plugin's key stays internal (DOCE-ENTRY-3.3).

Implementation: `src/engine/document-sections.ts`, `src/components/document-editor/layout-own-plugins.ts`
Verification: `src/engine/document-sections.test.ts`, `src/collab/editor-upkeep-room.test.ts`, `src/collab/action-sweep-upkeep.test.ts`

### DOCE-SECTIONS-1.2 - Section headers and footers

After a change, the plugin shall set each page's header and footer to its section's template regions (`setPageRegions`), outside the history, and leave a document whose regions already match unchanged. It does so while `enabled` says yes, always by default; in a room (a `session` with a connection), the editor passes whether its writer edits directly, so the editor of a writer who may only comment or suggest there sets no region (DOCE-COLLAB-6.2) and, through that writer's own changes, keeps every page header and footer as it was, in the same step of the history: a block format over everything leaves them as the room holds them (DOCE-COLLAB-7.2).

Implementation: `src/engine/document-sections.ts`
Verification: `src/engine/document-sections.test.ts`

### DOCE-SECTIONS-1.3 - Placeholders

While a section is empty, one page holding one empty text block, the plugin shall draw its template section's placeholder (`placeholder`) in that block (`de-section-placeholder`), which the writer's first character replaces.

Implementation: `src/engine/document-sections.ts`
Verification: `src/engine/document-sections.test.ts`, `e2e/sections.spec.ts`

## DOCE-SECTIONS-2 - Section commands

### DOCE-SECTIONS-2.1 - Starting a section

`insertDocumentSection(template, name)` shall start a section of a template section's name, or a plain section for `null`, after the top-level block the caret is in: the blocks after it shall move to the new section, which starts with its template section's content, or an empty paragraph, when there are none. The caret shall move to the new section's start. Each footnote's entry shall stay with its marker, with its text: each of the two sections holds the entries its blocks cite.

Implementation: `src/engine/document-sections.ts`
Verification: `src/engine/document-sections.test.ts`

### DOCE-SECTIONS-2.2 - Sections a writer cannot add

`insertDocumentSection` shall refuse a name the template has no section of, and a template section that is not insertable.

Implementation: `src/engine/document-sections.ts`
Verification: `src/engine/document-sections.test.ts`

### DOCE-SECTIONS-2.3 - Joining sections

`joinDocumentSectionBackward(template)` shall join the section the caret is in into the one before, its blocks after that section's, keeping the earlier section's name and the caret where it was. It shall refuse in the first section and in a section its template section requires. The joined section shall hold the footnote entries of both, each with its text.

Implementation: `src/engine/document-sections.ts`
Verification: `src/engine/document-sections.test.ts`

### DOCE-SECTIONS-2.4 - Paged sections

Both commands shall work on the whole document, where each section is one page of whole blocks however many pages the layout shows it on, so the blocks a section keeps or moves are whole; the pages are then laid out again.

Implementation: `src/engine/document-sections.ts`
Verification: `src/engine/document-sections.test.ts`

### DOCE-SECTIONS-2.5 - Sections in the template's order

`insertTemplateSection(template, name)` shall add a section of an insertable template section (`insertable`, not `required`) where the template places it, whatever the caret: after the last section the template places before it, the writer's plain sections on the way included, and before any the template places after it (as `syncTemplateSections` places a missing required section). It starts with its template section's content, or an empty paragraph, and the caret moves to its start; it is refused for a name the template has no such section of and for a section the document has already. `removeEmptyTemplateSections(template)` shall take out every section of such a template section that holds nothing, one empty text block, keeping at least one section, and is refused when there is none to take out.

Implementation: `src/engine/section-insertion.ts`, `src/engine/template-sync.ts`
Verification: `src/engine/section-insertion.test.ts`

### DOCE-SECTIONS-2.6 - Insert points

`listTemplateSectionInsertPoints(doc, template)` shall list, in the template's order, each insertable template section the document lacks with the position between sections where `insertTemplateSection` would add it, for a host's controls on the pages.

Implementation: `src/engine/section-insertion.ts`
Verification: `src/engine/section-insertion.test.ts`

### DOCE-SECTIONS-2.7 - Emptied sections

`createEmptySectionRemoval({ template, isRemote })`, which the document editor installs, shall take out each insertable section (DOCE-SECTIONS-2.5) that the writer's change leaves holding nothing, one empty text block, in the same undo step as that change, keeping at least one section. A section added empty, and a change from another writer (`isRemote`), shall be left as they are. Replacing or deleting a body Select All selection or text dragged across section bodies (DOCE-EDITING-2.6) keeps every section, including an insertable section whose body becomes empty. Undo and redo restore the section structure of the original edit.

Implementation: `src/engine/section-insertion.ts`, `src/engine/figure-defaults.ts`, `src/components/document-editor/use-document-layout.ts`
Verification: `src/engine/section-insertion.test.ts`, `src/pagination/projection-body-selection.test.ts`

## DOCE-SECTIONS-3 - Sections in the editor

### DOCE-SECTIONS-3.1 - Pages of a section's scope

The document editor shall install the sections plugin and lay each section out on pages of its own scope's size inside its own margins, with its own header, footer and numbering, and set its values again when the template changes.

Implementation: `src/components/document-editor/use-document-layout.ts`, `labs/reference/document.css`, `labs/src/sections.lab.tsx`
Verification: `e2e/sections.spec.ts`

### DOCE-SECTIONS-3.2 - Page breaks

A page break in a section shall end its page, and the content after it shall start the next page of the same section.

Implementation: `src/model/pagination/page-layout.ts`, `labs/src/sections.lab.tsx`
Verification: `e2e/sections.spec.ts`

### DOCE-SECTIONS-3.3 - Editing sections

Starting a section at the caret shall lay the moved blocks out on pages of the new section's scope with the caret in it, and joining it back shall lay them out on the earlier section's pages.

Implementation: `src/engine/document-sections.ts`, `labs/src/sections.lab.tsx`
Verification: `e2e/sections.spec.ts`

### DOCE-SECTIONS-3.4 - Centered pages

On pages, the reference stylesheet shall stack every page in one column, each centered in the editor, whatever its section's page size or orientation, with the same gap between pages as between sections.

Implementation: `labs/reference/document.css`, `labs/src/sections.lab.tsx`
Verification: `e2e/sections.spec.ts`

### DOCE-SECTIONS-3.5 - Adding a section on the pages

While the writer edits and does not suggest, the document editor shall show a button, "Add" followed by the section's label or else its name, at each place the document could take an insertable template section it lacks, after the last page of the section the template places before it; pressing it shall add that section there with its starting content, and the button shall go once the document has the section.

Implementation: `src/components/document-editor/section-insert-buttons.ts`, `src/components/document-editor/writing-decorations.ts`, `labs/reference/editor-chrome.css`, `labs/src/sections.lab.tsx`
Verification: `src/components/document-editor/writing-decorations.test.tsx`, `e2e/sections.spec.ts`

## DOCE-SECTIONS-4 - Keeping to the template

### DOCE-SECTIONS-4.1 - Drift

`listTemplateSectionDrift(doc, template)` shall list how a document's sections drifted from its template: each required section it lacks (`missing`), each section of a name the template does not have (`unexpected`), and each section the writer cannot edit whose content is not the template's (`stale`), with the template's tokens read as `readTemplateContent` reads them (`contentsTokens`). Content shall be compared node by node by type, attributes, marks and text, leaving out what is the document's own: each element's identity attributes (DOCE-SCHEMA-2.1) and each script block's output and what its run recorded beside it (when it ran, where the output came from and the signatures it carries), so a script is compared by its script and settings alone.

Implementation: `src/engine/template-sync.ts`
Verification: `src/engine/template-sync.test.ts`

### DOCE-SECTIONS-4.2 - Bringing sections back in line

`syncTemplateSections(template, options)` shall give each stale section the template's content again, each of its script blocks keeping the output and run record of the section's script block of the same script, in order, make each unexpected section a plain one, keeping its content, and add each missing required section after the sections the template places before it and the plain sections up to the next section the template places after it, with its starting content, giving each element it brings without an id one (DOCE-EDITING-1.1); it is refused when nothing drifted. The change shall be a system change (`markSystemChange`, DOCE-EDITING-3.2) outside the undo history, so the edit lock on the sections it brings back (DOCE-SECTIONS-4.3) and suggest mode let it pass. Inserting or restoring template content keeps each cited footnote's body, including a changed note in a locked section. Its marker and entry use an id free among the footnotes kept elsewhere in the document.

Implementation: `src/engine/template-sync.ts`, `src/engine/document-sections.ts`
Verification: `src/engine/template-sync.test.ts`

### DOCE-SECTIONS-4.3 - Sections the writer cannot edit

`createTemplateSectionLock(template)` shall lock every position of a section the writer cannot edit, for an edit lock (`createEditLock`): a section the template has follows the template as it is now, whatever the section stored when it was made, and any other section follows its own setting. `createDocumentSections` shall drop, outside the undo history, the stored lock of each section of the template's that the template now lets the writer edit. `combineLocks(...locks)` holds where any lock given holds, so a host keeps its own locks beside it.

Implementation: `src/engine/template-sync.ts`, `src/engine/document-sections.ts`
Verification: `src/engine/template-sync.test.ts`, `src/engine/document-sections.test.ts`

### DOCE-SECTIONS-4.4 - Sections in the template's order

`listTemplateSectionDrift` shall also list each section of the template's that comes after one the template places after it (`misplaced`), in the document's order, and `syncTemplateSections` shall move each, in the template's order, to its place among the template's sections as `insertTemplateSection` places one (DOCE-SECTIONS-2.5); plain sections stay where they are. The drift banner names such a section "out of order".

Implementation: `src/engine/template-sync.ts`, `src/components/document-editor/banner-labels.ts`
Verification: `src/engine/template-sync.test.ts`

## DOCE-SECTIONS-5 - Headers and footers in place

### DOCE-SECTIONS-5.1 - Editing the regions on the pages

While `createRegionEditing` is enabled, which the document editor's `onRegionChange` turns on, every page's header and footer shall be editable, an empty one holding a paragraph to type in; a writer's edit in one shall show in the same region of every page of its section, and an edit of the document's own region in every page of a section that shows it, neither the section nor its template section setting its own, in the same transaction, so keys typed before the template holds the edit are all kept; it shall stand over the template's region (`getRegionEdits`) until the template holds it, and be handed to `onChange` as the section, the region and its stored content (`writeStoredContent`). While it is not enabled, a change the writer still makes inside a read-only region, as an input method composing in the DOM can, shall be no edit: the region takes its template's content back in the same transaction, and nothing is handed to `onChange`.

Implementation: `src/engine/region-editing.ts`, `src/model/templates/page-regions.ts`, `src/engine/document-sections.ts`, `src/components/document-editor/use-document-layout.ts`
Verification: `src/engine/region-editing.test.ts`, `e2e/template-editor.spec.ts`, `e2e/template-content.spec.ts`

### DOCE-SECTIONS-5.2 - Section content and placeholders in place

While `createTemplateContentEditing` is enabled, which the document editor's `onTemplatePartChange` turns on, on a template's preview shown in parts (DOCE-TEMPLATES-8.6) each section shall be marked with what it holds (`data-template-part`: `content`, `placeholder` or `sample`), and a writer's edit of a template section's starting content or placeholder shall be handed to `onChange` as the section's name, the part and its stored content (`writeStoredContent`), which `withTemplatePart` writes into the template. An empty content part shows the template section's placeholder (DOCE-SECTIONS-1.3) as the template has it now. It marks nothing and hands on nothing while it is off. An edited part includes all its pages and its footnotes' current bodies.

Implementation: `src/engine/template-content-editing.ts`, `src/model/templates/template-preview.ts`, `src/components/document-editor/use-document-layout.ts`, `labs/src/template-content.lab.tsx`
Verification: `src/engine/template-content-editing.test.ts`, `e2e/template-content.spec.ts`

### DOCE-SECTIONS-5.3 - The toolbar in template content and the read-only sample

The editor's toolbar shall work in the pages' headers and footers and in a template section's content and placeholder as it does in a document, its marks, lists and variables handed on as edits of the region or part, an edit that only marks text or sets a node's attributes included. With `isTemplatePreviewLocked` as the editing lock (`isLocked` of `createDocumentEditing`), the sample around them shall be read-only, a section's own sample shown alone (a third section of its name) included, its toolbar disabled there, and while template content is edited a writer's change that would add, remove or rename a section shall be refused.

Implementation: `src/engine/template-content-editing.ts`, `src/engine/region-editing.ts`, `labs/src/template-content.lab.tsx`
Verification: `src/engine/template-content-editing.test.ts`, `src/engine/region-editing.test.ts`, `e2e/template-content.spec.ts`

### DOCE-SECTIONS-5.4 - Tables in the regions while a template is edited

A table in a page header or footer shall be edited as in the body while region editing is on: its cells take typed text and the table commands, such as adding a column, and the edit shows in the same region of every page of its section and is handed to `onChange`, the table's border setting kept. While region editing or template content editing is on, the editor's root shall be marked `data-template-editing`, so a stylesheet can show the cells of a borderless table (`table-border-none`), which draws no border, by a guide; the reference stylesheet draws a dashed one.

Implementation: `src/engine/region-editing.ts`, `src/engine/template-content-editing.ts`, `labs/reference/document.css`, `labs/src/template-content.lab.tsx`
Verification: `src/engine/region-editing.test.ts`, `e2e/template-content.spec.ts`

## Hooks

| Hook                     | Kind      | Values                             | Description                                                              |
| ------------------------ | --------- | ---------------------------------- | ------------------------------------------------------------------------ |
| `data-numbering`         | attribute | `restart`                          | On a section whose template section restarts numbering.                  |
| `de-section-placeholder` | root      |                                    | The placeholder an empty section shows.                                  |
| `de-section-insert`      | root      |                                    | The button that adds a template section the document lacks.              |
| `data-section-name`      | attribute | section name                       | On an add-section button, the template section it adds.                  |
| `data-template-part`     | attribute | `content`, `placeholder`, `sample` | On each section of a preview shown in parts while its content is edited. |
| `data-template-editing`  | attribute | `true`                             | On the editor's root while a template's regions or content are edited.   |
