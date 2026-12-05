// Four sides as one row, such as the page margins, in millimetres on an A or B size page, in
// inches on another page and in pixels for the web layout, or a contents list's padding, in points. Each side holds the scope's own value
// and shows the one it inherits while it has none.

import { isComposingKey } from '@flamboyantengineer/ui-components/core';
import {
  type BoxSide,
  FourSidePropertyStrip,
} from '@flamboyantengineer/ui-components/four-side-property-strip';
import { useContext, useEffect, useState } from 'react';
import { isString } from '../../utils/value-guards.js';
import { useCommitOnLeave, useTemplateDraft, useTextDraft } from './setting-drafts.js';
import { SettingProblemsContext } from './template-problems.js';
import type { Rows } from './template-rows.js';
import { settingAt } from './template-settings.js';

// Millimetres in each unit a margin may be written in.
const MILLIMETRES = new Map<string, number>([
  ['mm', 1],
  ['cm', 10],
  ['in', 25.4],
  ['pt', 25.4 / 72],
  ['px', 25.4 / 96],
]);

/**
 * A length in the unit given, with every digit it holds, so 0.125in stays 0.125, rounded only past
 * a conversion's noise; null when it is not a length.
 */
function lengthIn(value: unknown, unit: 'mm' | 'in' | 'pt' | 'px'): number | null {
  const match = /^(\d+(?:\.\d+)?)(mm|cm|in|pt|px)$/.exec(String(value ?? '').trim());
  const factor = match ? MILLIMETRES.get(match[2] ?? '') : undefined;
  if (!match || !factor) return null;
  const millimetres = Number(match[1]) * factor;
  return Number((millimetres / (MILLIMETRES.get(unit) ?? 1)).toPrecision(12));
}

/** The unit a page size's margins are written in: millimetres for A and B sizes, else inches. */
const marginUnit = (size: unknown): 'mm' | 'in' =>
  isString(size) && /^[AB]\d+$/.test(size) ? 'mm' : 'in';

const SIDES: readonly BoxSide[] = ['top', 'right', 'bottom', 'left'];

// A side's value: a non-negative number, with a decimal point or comma, and an absolute unit or
// none, which is the strip's own.
const TYPED_SIDE = /^(\d+(?:[.,]\d*)?|[.,]\d+)\s*(mm|cm|in|pt|px)?$/i;

/** What a side's typed text writes: a length with its unit, the strip's when none is typed. */
function typedSide(text: string, unit: string): string | null {
  const match = TYPED_SIDE.exec(text.trim());
  if (!match) return null;
  const number = Number((match[1] ?? '').replace(',', '.'));
  return `${String(number)}${match[2]?.toLowerCase() ?? unit}`;
}

// One side's value: the strip's own small input, holding what is typed as a draft until Enter or
// leaving it commits a number, or inheriting once emptied; Escape puts the value back, and a draft
// that is not a number says so and is never committed.
function SideInput({
  label,
  value,
  inherited,
  unit,
  isDisabled,
  field,
  onChange,
  onProblem,
}: {
  label: string;
  value: number | null;
  inherited: number | null;
  /** The strip's unit, which a typed number without one is in. */
  unit: string;
  isDisabled: boolean | undefined;
  /** Whether the strip shows a message for the side, and its id. */
  field: { isInvalid: boolean; errorId: string | undefined };
  onChange: (value: string | null) => void;
  onProblem: (isInvalid: boolean) => void;
}) {
  const external = value === null ? '' : String(value);
  const [text, setText] = useTextDraft(external);
  const isInvalid = text !== external && text.trim() !== '' && typedSide(text, unit) === null;
  useTemplateDraft(isInvalid ? 'invalid' : text === external ? 'clean' : 'pending');
  useEffect(() => {
    onProblem(isInvalid);
  }, [onProblem, isInvalid]);
  const commit = () => {
    const typed = text.trim();
    if (typed === external || isInvalid) return;
    onChange(typed === '' ? null : typedSide(typed, unit));
  };
  useCommitOnLeave(commit);
  return (
    <input
      aria-label={label}
      aria-invalid={isInvalid || field.isInvalid || undefined}
      aria-describedby={field.errorId}
      inputMode="decimal"
      disabled={isDisabled}
      placeholder={inherited === null ? undefined : String(inherited)}
      value={text}
      onChange={(event) => setText(event.currentTarget.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (isComposingKey(event.nativeEvent)) return;
        if (event.key === 'Enter') commit();
        if (event.key === 'Escape' && text !== external) {
          event.preventDefault();
          event.stopPropagation();
          setText(external);
        }
      }}
    />
  );
}

/**
 * The rules of the template each side breaks, as the strip says them: its own setting's, and for a
 * page's margins the page's room across on the left and right and its room down on the top and
 * bottom (DOCE-FORMAT-2.4, DOCE-FORMAT-2.5).
 */
function useBrokenSides(path: readonly string[], { label, page }: { label: string; page: string }) {
  const problems = useContext(SettingProblemsContext);
  const at = path.join('.');
  const across = problems.get(at);
  const down = at === 'page.margins' ? problems.get('page') : undefined;
  const brokenAt = (side: BoxSide) => {
    const own = problems.get(`${at}.${side}`);
    if (own !== undefined) return `${label} ${own}`;
    const isAcross = side === 'left' || side === 'right';
    if (isAcross && across !== undefined) return `${label} ${across}`;
    if (!isAcross && down !== undefined) return `${page} ${down}`;
    return undefined;
  };
  return Object.fromEntries(SIDES.map((side) => [side, brokenAt(side)])) as Partial<
    Record<BoxSide, string>
  >;
}

/**
 * Four sides at a path of the rows' target: the page margins in the page's own unit, or in pixels
 * for the web layout, or a length in points.
 */
export function SidesRow({
  context,
  path,
  label,
  side: noun,
  unit: kind,
}: {
  context: Rows;
  path: readonly string[];
  label: string;
  /** What one side is called, after its name, such as `margin` in `Top margin`. */
  side: string;
  unit: 'page' | 'pt';
}) {
  const { target, labels, props } = context;
  const [invalid, setInvalid] = useState<ReadonlySet<BoxSide>>(new Set());
  const [problems] = useState(
    () =>
      Object.fromEntries(
        SIDES.map((side) => [
          side,
          (isInvalid: boolean) =>
            setInvalid((before) => {
              if (before.has(side) === isInvalid) return before;
              const next = new Set(before);
              if (isInvalid) next.add(side);
              else next.delete(side);
              return next;
            }),
        ]),
      ) as Record<BoxSide, (isInvalid: boolean) => void>,
  );
  const read = (at: readonly string[]) => ({
    own: settingAt(target.own, at),
    inherited: target.inherited ? settingAt(target.inherited, at) : undefined,
  });
  const size = read(['page', 'size']);
  const unit =
    kind === 'pt' ? 'pt' : props.layout === 'web' ? 'px' : marginUnit(size.own ?? size.inherited);
  const broken = useBrokenSides(path, { label, page: labels.thePage });
  return (
    <FourSidePropertyStrip
      label={label}
      unit={unit}
      errors={Object.fromEntries(
        SIDES.flatMap((side) => {
          const message = invalid.has(side) ? labels.numberInvalid : broken[side];
          return message ? [[side, message]] : [];
        }),
      )}
      isOverridden={SIDES.some((side) => read([...path, side]).own !== undefined)}
      renderSide={(side, field) => {
        const value = read([...path, side]);
        return (
          <SideInput
            label={`${labels.sides[side]} ${noun}`}
            value={lengthIn(value.own, unit)}
            inherited={lengthIn(value.inherited, unit)}
            unit={unit}
            isDisabled={props.isDisabled}
            field={field}
            onChange={(next) => target.set([...path, side], next)}
            onProblem={problems[side]}
          />
        );
      }}
    />
  );
}
