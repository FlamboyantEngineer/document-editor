// The schema part of the model's exports, re-exported whole by the model's index.

export type { FormatCaptionLineTextOptions } from './caption-text.js';
export { deriveLinkedCodeBlockCaption, formatCaptionLineText } from './caption-text.js';
export type { DocumentKitOptions } from './document-schema.js';
export {
  createDocumentKit,
  createDocumentSchema,
  createDocumentSchemaExtensions,
} from './document-schema.js';
export type {
  DocumentRegion,
  DocumentSection,
  RegionAt,
  RegionKind,
} from './document-structure.js';
export {
  findRegionAt,
  findRegionBeside,
  findSectionAt,
  getRegionKind,
  isStructureNode,
  listDocumentRegions,
  listDocumentSections,
  listSectionRegions,
} from './document-structure.js';
export { EMPTY_AI_SESSION, TABLE_BORDER_1PX_CLASS } from './dom-attributes.js';
export type { IdentityAttribute, IdentityAttributeCopy } from './element-attributes.js';
export { INLINE_EMBED_NODE, isInlineEmbed } from './embed-nodes.js';
export { getMentionPresentation } from './inline-atom-nodes.js';
export type { DocumentLayoutPreset, DocumentLayoutPresetId } from './layout-presets.js';
export { DOCUMENT_LAYOUT_PRESETS } from './layout-presets.js';
export {
  addMarkInOrder,
  compareMarks,
  isSelfOverlapping,
  orderDocumentMarks,
  orderMarks,
} from './mark-order.js';
export { DOCUMENT_MARK_ORDER, DOCUMENT_NODE_ORDER } from './node-order.js';
export { getTableCaptionLineStyle } from './object-layout.js';
export type { DocumentSchemaOptions, ResolvedSchemaOptions } from './schema-options.js';
export type { ScriptProvenance, ScriptSignature } from './script-nodes.js';
