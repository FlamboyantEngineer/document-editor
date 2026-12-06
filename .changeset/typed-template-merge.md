---
'@flamboyantengineer/document-editor': minor
---

`mergeTemplateSettings` returns nothing when neither side sets any settings (its type now says so), and still returns the settings' type when the inherited settings are given. A template's and a section's `extensions`, and script provenance and signature records, are typed as read-only decoded fields (`Fields`); stored node and mark attributes are typed the same way.
