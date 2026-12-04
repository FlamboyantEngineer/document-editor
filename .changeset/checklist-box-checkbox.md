---
'@flamboyantengineer/document-editor': minor
---

A checklist item's box is a checkbox to assistive technology: `role="checkbox"` with `aria-checked` as the item is ticked, so a screen reader hears its state. The new schema option `checklistBoxLabel` names the box (`Done` by default); `createCoreNodesExtension(options)` replaces the internal `coreNodesExtension` constant.
