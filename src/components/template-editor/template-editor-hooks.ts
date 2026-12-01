// The template editor's styling hooks, shared by its modules.

import { createHooks } from '../../utils/hooks.js';

export const templateEditorHooks = createHooks('template-editor', [
  'font-option',
  'problems',
  'setting',
  'strip',
  'unit',
]);
