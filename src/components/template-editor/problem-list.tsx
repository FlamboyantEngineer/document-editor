// The rules the edited template breaks, listed at the top of the template editor while it breaks
// any, so a setting in a closed section or another scope can be found; each field that breaks one
// says so too. A template that breaks a rule cannot be saved.

import { PropertySection } from '@flamboyantengineer/ui-components/property-panel';
import { useTemplateDraft } from './setting-drafts.js';
import { templateEditorHooks as hooks } from './template-editor-hooks.js';

/** The template's errors, each naming its setting, under a title; nothing while there are none. */
export function ProblemList({ errors, title }: { errors: readonly string[]; title: string }) {
  // The rules broken hold a save as a field's draft that is not valid does.
  useTemplateDraft(errors.length ? 'invalid' : 'clean');
  if (!errors.length) return null;
  return (
    <PropertySection id="problems" title={title}>
      <ul {...hooks.slot('problems')} role="alert">
        {errors.map((error) => (
          <li key={error}>{error}</li>
        ))}
      </ul>
    </PropertySection>
  );
}
