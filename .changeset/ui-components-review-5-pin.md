---
'@flamboyantengineer/document-editor': minor
---

ui-components pin 514b354 to 5f8a947 (its review 5 fixes and one-name-per-idea renames), and the editor takes the base library's names:

- `DocumentBanner.onDismiss` is now `onClose`, as the base library's `Banner` names it.
- Helpers come from the base library's `./utils` (`isComposingKey`, `useResizeObserver`, `getColorIndex`, codecs, `copyText`, `copyRichText`); `useStrings`, `useStorage` and `useLocale` replace the `useUi…` hooks.
- Floating toolbars close through `onClose`, lists take `emptyState`, the template panel `isSearchable`, comment cards `menuItems`, the presence avatars `onPersonAction`, and segment options their `id`.
- The labelled pickers of the reference and abbreviation dialogs and the template editor's numbering setting are `ComboboxField`s, as `Combobox` no longer takes a label; a host's sheet styling these pickers targets `ui-combobox-field`.
