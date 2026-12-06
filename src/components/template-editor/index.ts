export { type TemplateDraftState, useTemplateDraft } from './setting-drafts.js';
export { TEMPLATE_SECTIONS, type TemplateReferenceType } from './settings-catalog.js';
export type { TemplateEditorLabels, TemplateEditorProps } from './template-editor.js';
export { TemplateEditor, withRegionChange } from './template-editor.js';
export type {
  TemplateExtensionField,
  TemplateExtensionPane,
  TemplateExtensionRow,
  TemplateExtensionSection,
  TemplateExtensionSlots,
} from './template-extensions.js';
export type { TemplateIdentityLabels, TemplateParentOption } from './template-identity.js';
export { formatTemplateId } from './template-identity.js';
export type { TemplateScopeLabels } from './template-scope.js';
export type { TemplateScope, TemplateScopeProps } from './template-scope-state.js';
export type { SectionNameProblem, SectionRename } from './template-section-list.js';
export {
  createSectionName,
  formatSectionName,
  renameSection,
  withNamedSection,
  withoutSection,
  withSectionAt,
  withSectionMoved,
} from './template-section-list.js';
export type {
  SettingKind,
  StylePart,
  TemplateSetting,
  TemplateSettingCard,
  TemplateSettingSection,
  TemplateSettingsLabels,
} from './template-settings.js';
export {
  DEFAULT_CODE_FONTS,
  DEFAULT_FONTS,
  NUMBERING_HINT,
  TEXT_STYLES,
  withSetting,
} from './template-settings.js';
