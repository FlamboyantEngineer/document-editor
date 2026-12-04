import { EditorState } from 'prosemirror-state';
import type { RefObject } from 'react';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import {
  BASE_TEMPLATE,
  type LayoutRules,
  signatureSize,
  type TemplateFile,
} from '../../model/index.js';
import type { PagedProjection } from '../../pagination/index.js';
import { isFunction } from '../../utils/value-guards.js';
import { engineRules, projectionStates, sameRules, sectionRules } from './start-paging.js';
import type { DocumentLayoutOptions } from './use-document-layout.js';

const section = (sectionName: string) => {
  const type = documentSchema.nodes.page_section;
  if (!type) throw new Error('no page section');
  return type.create({ sectionName });
};

// A template whose section `name` repeats no table header, and whose section `other` does.
const withSections = (name: string): TemplateFile => ({
  ...BASE_TEMPLATE,
  sections: [
    { name, content: [], styles: { table: { repeatHeader: false } } },
    { name: 'other', content: [], styles: { table: { repeatHeader: true } } },
  ],
});

// A host rule with its own size sizes signatures instead.
const size = () => ({ width: 80, height: 30 });

describe('the layout rules of each section', () => {
  it('DOCE-PAGINATION-4.5 reads the latest template and host rules as a section lays out', () => {
    const latest = {
      current: { template: withSections('annex') },
    } as unknown as RefObject<DocumentLayoutOptions>;
    const rulesOf = sectionRules(latest);
    if (!isFunction(rulesOf)) throw new Error('no rules by section');
    expect(rulesOf(section('annex'), 0)).not.toBe(rulesOf(section('other'), 1));
    // The section renamed and the host's rules changed, without paging starting again.
    const heading = { keepsWithHeading: false };
    const layoutRules: LayoutRules = { heading };
    Object.assign(latest, { current: { template: withSections('appendix'), layoutRules } });
    const appendix = rulesOf(section('appendix'), 0);
    expect(appendix).not.toBe(rulesOf(section('other'), 1));
    expect(appendix).toBe(rulesOf(section('appendix'), 2));
    expect(appendix.heading).toBe(heading);
    // The same rules passed again as another object, as a host passing them inline does.
    Object.assign(latest, {
      current: {
        template: withSections('appendix'),
        layoutRules: { heading: { keepsWithHeading: false } },
      },
    });
    expect(rulesOf(section('appendix'), 3)).toBe(appendix);
  });

  it('DOCE-PAGINATION-5.11 tells host rules apart by their entries', () => {
    const heading = { keepsWithHeading: false };
    expect(sameRules({ heading }, { heading })).toBe(true);
    expect(sameRules(undefined, {})).toBe(true);
    // The same settings in a new object, as rules passed inline on each render are.
    expect(sameRules({ heading }, { heading: { keepsWithHeading: false } })).toBe(true);
    expect(sameRules({ heading }, { heading: { keepsWithHeading: true } })).toBe(false);
    expect(sameRules({ heading }, undefined)).toBe(false);
  });

  it('DOCE-PAGINATION-14.3 sizes signatures by the library’s rule unless the host passes its own', () => {
    let host: LayoutRules | undefined;
    const rules = engineRules(() => host);
    expect(rules().signature?.size).toBe(signatureSize);
    expect(rules()).toBe(rules());
    host = { signature: { size } };
    expect(rules().signature?.size).toBe(size);
    expect(rules().paragraph).toBeDefined();
    // One without a size replaces the library's whole: signatures are then measured as drawn.
    host = { signature: { keepsWithHeading: true } };
    expect(rules().signature).toEqual({ keepsWithHeading: true });
  });
});

describe('the projection states told to the pages', () => {
  it('DOCE-EDITOR-1.7 tells each state the pages take, and a host state handed in once, as it ends', () => {
    const opened = EditorState.create({ schema: documentSchema });
    const replugged = opened.reconfigure({ plugins: [] });
    const shown = replugged.apply(replugged.tr.insertText('Shown'));
    const states = projectionStates();
    const told: EditorState[] = [];
    const stop = states.onState((state) => told.push(state));
    states.take(opened);
    expect(told).toEqual([opened]);
    // The projection takes the host's plugins, then the pages of its document.
    let latest = opened;
    const projection = {
      get projection() {
        return latest;
      },
      update: () => {
        for (const state of [replugged, shown]) {
          latest = state;
          states.take(state);
        }
      },
    } as unknown as PagedProjection;
    states.handing(projection)(shown);
    expect(told).toEqual([opened, shown]);
    // A host state handed in while another is, as a resync of a refused change: told once, at the
    // outer one's end.
    const nested = {
      get projection() {
        return latest;
      },
      update: () => {
        states.handing(projection)(shown);
        expect(told).toHaveLength(2);
        latest = opened;
        states.take(opened);
      },
    } as unknown as PagedProjection;
    states.handing(nested)(opened);
    expect(told).toEqual([opened, shown, opened]);
    stop();
    states.take(opened);
    expect(told).toHaveLength(3);
  });
});
