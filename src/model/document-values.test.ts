// What a document stores beside its content (DOCE-FORMAT-1.7): its language and its variables'
// texts.

import { Transform } from 'prosemirror-transform';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { canonicalLanguage, storedValue, storedValues } from './document-values.js';
import {
  BASE_TEMPLATE,
  getDocumentDirection,
  getDocumentLanguage,
  readDocumentFile,
} from './index.js';

const empty = () =>
  readDocumentFile({ formatVersion: 1, sections: [{ name: null, content: [] }] }, documentSchema)
    .doc;

describe('document values', () => {
  it('DOCE-PAGINATION-9.16 takes the document language, else the template one, else English', () => {
    const doc = empty();
    expect(getDocumentLanguage(doc, { language: 'fr-CA' })).toBe('fr-CA');
    expect(getDocumentLanguage(doc, BASE_TEMPLATE)).toBe('en');
    expect(getDocumentLanguage(doc, null)).toBe('en');
    // A template language that is no tag counts as none.
    expect(getDocumentLanguage(doc, { language: 'not a tag!' })).toBe('en');
    const own = new Transform(doc).setDocAttribute('language', 'de-CH').doc;
    expect(getDocumentLanguage(own, { language: 'fr-CA' })).toBe('de-CH');
    // Never empty, so a layout never falls back to a browser's default.
    expect(getDocumentLanguage(null, { language: '' })).toBe('en');
  });

  it('DOCE-PAGINATION-9.12 takes the document direction, else the template one, else left to right', () => {
    const doc = empty();
    expect(getDocumentDirection(doc, BASE_TEMPLATE)).toBe('ltr');
    expect(getDocumentDirection(doc, { direction: 'rtl' })).toBe('rtl');
    // A template direction of another kind counts as none.
    expect(getDocumentDirection(doc, { direction: 'auto' })).toBe('ltr');
    const own = new Transform(doc).setDocAttribute('direction', 'ltr').doc;
    expect(getDocumentDirection(own, { direction: 'rtl' })).toBe('ltr');
    expect(getDocumentDirection(null, null)).toBe('ltr');
    expect(() => documentSchema.topNodeType.create({ direction: 'auto' }, doc.content)).toThrow();
  });

  it('DOCE-FORMAT-1.7 writes a language tag in its canonical form', () => {
    expect(canonicalLanguage('EN-gb')).toBe('en-GB');
    expect(canonicalLanguage(' th ')).toBe('th');
    expect(canonicalLanguage('')).toBeNull();
    expect(canonicalLanguage('en_GB!')).toBeNull();
    expect(canonicalLanguage(null)).toBeNull();
  });

  it('DOCE-FORMAT-1.7 refuses a language or values of the wrong kind on the top node', () => {
    const doc = empty();
    expect(() => documentSchema.topNodeType.create({ language: 'EN-gb' }, doc.content)).toThrow();
    expect(() =>
      documentSchema.topNodeType.create({ values: { 'document.name': 3 } }, doc.content),
    ).toThrow();
    const valued = documentSchema.topNodeType.create(
      { language: 'en-GB', values: { 'document.name': 'Interface notes' } },
      doc.content,
    );
    expect(storedValue(valued, 'document.name')).toBe('Interface notes');
    expect(storedValue(valued, 'document.owner')).toBe('');
    expect(storedValue(doc, 'constructor')).toBe('');
    expect(storedValue(valued, 'toString')).toBe('');
    const named = new Transform(doc).setDocAttribute('values', {
      constructor: 'Document value',
    }).doc;
    expect(storedValue(named, 'constructor')).toBe('Document value');
    expect(storedValues(doc)).toEqual({});
  });
});
