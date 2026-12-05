---
'@flamboyantengineer/document-editor': minor
---

Template settings are typed as the JSON they are stored as: `settingAt` reads a template or one of its sections and returns a `JsonValue`, `withSetting` takes a `JsonValue` and checks the edited template still has its version and id, and `TemplateExtensionField` values and `onChange` are `JsonValue`. `PagesLayout.doc` and the attributes of a `setAttrs` automation edit are JSON objects. A room-mode session refuses a connection whose document is not a Y.Doc of the editor's `@y/y`, or whose awareness presence cannot use, as a failed open.
