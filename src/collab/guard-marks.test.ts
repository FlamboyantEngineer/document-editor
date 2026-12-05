import type { Mark } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { canChangeGuardMarks } from './guard-marks.js';

// A reader who may decide but not edit accepts another writer's suggested insertion.
const options = {
  actor: 'reviewer',
  permissions: { edit: false, suggest: false, comment: false, decide: true, manageProposals: true },
};
const suggested: readonly Mark[] = [
  documentSchema.mark('insertion', { dataId: 'i1', dataAuthor: 'writer' }),
];

// The contributor mark accepted text takes, its session stored as given: the schema does not check
// a session, so a writer may store any value.
const credited = (session: string | number | null) => [
  documentSchema.mark('contributor', { dataAuthor: 'writer', dataAiSession: session }),
];

describe('canChangeGuardMarks', () => {
  it('DOCE-COLLAB-7.2 lets accepting an insertion name its suggester as contributor', () => {
    expect(canChangeGuardMarks(suggested, credited(null), options)).toBe(true);
  });

  it('DOCE-COLLAB-7.2 refuses accepting an insertion into a contributor naming a session', () => {
    expect(canChangeGuardMarks(suggested, credited('s1'), options)).toBe(false);
    expect(canChangeGuardMarks(suggested, credited(5), options)).toBe(false);
  });
});
