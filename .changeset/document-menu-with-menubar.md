---
'@flamboyantengineer/document-editor': minor
---

The toolbar's document menu hides while the menubar shows, since the menubar's Tools and File menus hold the same entries. `DocumentMenuFeatures` takes `menubar`. A host that wants both keeps the item through the toolbar's `arrange` with its own `isVisible`.
