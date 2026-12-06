// What keeps the edited template from being saved: the errors of `validateTemplateFile` over what
// the template inherits, and the message each field of the scope shown takes from them. A field
// whose setting breaks a rule shows why, in the validator's words after the field's own label.
// The validator reads stored documents, which the workspace otherwise loads only with its preview,
// so it loads on first use, as the preview does (DOCE-ENTRY-2.5).

import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { validateTemplateFile } from '../../model/format/template-format-validate.js';
import type { TemplateFile } from '../../model/index.js';
import { isString } from '../../utils/value-guards.js';

type Validate = typeof validateTemplateFile;

// The validator, once loaded, and its load, shared by every editor.
let loaded: Validate | null = null;
let loading: Promise<Validate> | null = null;

const loadValidate = () =>
  (loading ??= import('../../model/format/template-format-validate.js').then(
    (module) => (loaded = module.validateTemplateFile),
  ));

// The validator: null until it has loaded, which the editor starts as it mounts.
function useValidate(): Validate | null {
  const [validate, setValidate] = useState<Validate | null>(() => loaded);
  useEffect(() => {
    if (validate) return undefined;
    let live = true;
    void loadValidate().then((next) => {
      if (live) setValidate(() => next);
    });
    return () => {
      live = false;
    };
  }, [validate]);
  return validate;
}

/** The problems of the scope shown, by a setting's path in it, such as `styles.heading1.size`. */
type SettingProblems = ReadonlyMap<string, string>;

/** A template's problems, and those of the scope shown, by setting. */
interface TemplateProblems {
  errors: readonly string[];
  problems: SettingProblems;
}

// Whether the scope's problems read back are what they were written as: a setting and its problem.
const isProblemEntries = (value: unknown): value is [string, string][] =>
  Array.isArray(value) &&
  value.every((entry) => Array.isArray(entry) && entry.length === 2 && entry.every(isString));

// An id and a parent are the host's to check before it saves: it asks for an id the template lacks
// and refuses a parent that inherits from the template.
const HOST_CHECKED = new Set(['template.id', 'template.parent']);

/**
 * The errors that keep a template from being saved, each naming its setting: the template is
 * validated over `resolved`, itself resolved with what it inherits, or over the base template.
 */
function templateProblemsOf(
  validate: Validate,
  template: TemplateFile,
  options: { resolved?: TemplateFile | undefined; referenceTypes?: readonly string[] | undefined },
): readonly string[] {
  return validate(template, {
    parent: options.resolved,
    referenceTypes: options.referenceTypes,
  }).filter((error) => !HOST_CHECKED.has(placeOf(error).path));
}

// An error's setting and what it says of it: `template.styles.paragraph.size is too small` names
// `template.styles.paragraph.size`, and a content error ends its setting with a colon.
function placeOf(error: string) {
  const space = error.indexOf(' ');
  const path = space < 0 ? error : error.slice(0, space);
  return { path: path.replace(/:$/, ''), message: space < 0 ? '' : error.slice(space + 1) };
}

/**
 * The problems of a scope by a setting's path in it: the document's settings for null, or the
 * section of `listed` named `scope`, by its place in the list as the validator names it.
 */
function scopeProblemsOf(
  errors: readonly string[],
  { listed, scope }: { listed: TemplateFile; scope: string | null },
): SettingProblems {
  const index = scope === null ? -1 : (listed.sections ?? []).findIndex((s) => s.name === scope);
  const prefix = index < 0 ? 'template.' : `template.sections[${String(index)}].`;
  const problems = new Map<string, string>();
  for (const error of errors) {
    const { path, message } = placeOf(error);
    if (!path.startsWith(prefix)) continue;
    const at = path.slice(prefix.length);
    if (index < 0 && at.startsWith('sections[')) continue;
    if (!problems.has(at)) problems.set(at, message);
  }
  return problems;
}

const NO_ERRORS: readonly string[] = [];

/**
 * The edited template's errors, and the problems of the scope shown, which keep their identity while
 * they read the same, so the fields, of which a template has several hundred, render again only
 * when their problems change. None until the validator has loaded.
 */
export function useTemplateProblems(
  template: TemplateFile,
  options: {
    resolved: TemplateFile | undefined;
    referenceTypes: readonly { readonly type: string }[] | undefined;
    listed: TemplateFile;
    scope: string | null;
  },
): TemplateProblems {
  const { resolved, listed, scope } = options;
  const types = options.referenceTypes?.map((each) => each.type).join('\n');
  const validate = useValidate();
  const errors = useMemo(
    () =>
      validate
        ? templateProblemsOf(validate, template, { resolved, referenceTypes: types?.split('\n') })
        : NO_ERRORS,
    [validate, template, resolved, types],
  );
  const signature = JSON.stringify([...scopeProblemsOf(errors, { listed, scope })]);
  const problems: SettingProblems = useMemo(() => {
    const entries: unknown = JSON.parse(signature);
    return new Map(isProblemEntries(entries) ? entries : []);
  }, [signature]);
  return { errors, problems };
}

/** The problems of the scope the editor shows. */
export const SettingProblemsContext = createContext<SettingProblems>(new Map());

/**
 * The problem of a setting at a path of the scope shown, as its field says it: after the field's
 * label, such as `Size is too large: …`; undefined when it has none.
 */
export function useSettingProblem(
  path: readonly string[] | undefined,
  label: string,
): string | undefined {
  const problems = useContext(SettingProblemsContext);
  const message = path ? problems.get(path.join('.')) : undefined;
  return message === undefined ? undefined : `${label} ${message}`;
}
