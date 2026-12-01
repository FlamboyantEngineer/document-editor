// The WordprocessingML schema check of a written word processing document: every part in Word's
// main namespace validated against the transitional schema in `fixtures/docx/schema/`, as a word
// processor's strict reader would read it. Only Node runs it, so a test that uses it starts with
// `// @vitest-environment node`.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateXML } from 'xmllint-wasm';

const SCHEMA_DIRECTORY = join(import.meta.dirname, 'fixtures/docx/schema');

const schemaFiles = readdirSync(SCHEMA_DIRECTORY)
  .filter((file) => file.endsWith('.xsd'))
  .map((file) => ({
    fileName: file,
    contents: readFileSync(join(SCHEMA_DIRECTORY, file), 'utf8'),
  }));

// The parts the schema describes: every part of `word/` but the comments' extension, which is in a
// namespace of its own.
const isSchemaPart = (path: string) =>
  /^word\/[^/]+\.xml$/.test(path) && path !== 'word/commentsExtended.xml';

// The attributes of Word's later extensions, which markup compatibility lets a reader ignore and
// the schema does not know, such as a comment paragraph's `w14:paraId`.
const withoutExtensions = (xml: string) => xml.replace(/\s(?:w14|w15|mc):[A-Za-z]+="[^"]*"/g, '');

/**
 * The schema errors of written documents' parts, each as `<document>:<part>: <message>`; empty
 * when every part is valid. Each document is a map of its parts by path, as `readZipParts` reads.
 */
export async function wordSchemaErrors(
  documents: ReadonlyMap<string, ReadonlyMap<string, string>>,
): Promise<string[]> {
  const names = new Map<string, string>();
  const xml = [...documents].flatMap(([document, parts], index) =>
    [...parts]
      .filter(([path]) => isSchemaPart(path))
      .map(([path, contents]) => {
        const fileName = `document${String(index)}-${path.slice(5)}`;
        names.set(fileName, `${document}:${path}`);
        return { fileName, contents: withoutExtensions(contents) };
      }),
  );
  if (!xml.length) return [];
  const wml = schemaFiles.find((file) => file.fileName === 'wml.xsd');
  if (!wml) throw new Error('The WordprocessingML schema is missing');
  const result = await validateXML({
    xml,
    schema: wml,
    preload: schemaFiles.filter((file) => file !== wml),
    maxMemoryPages: 4096,
  });
  return result.errors.map((error) => {
    const file = error.loc?.fileName ?? '';
    const message = error.message
      .replace('Schemas validity error : ', '')
      .replace(/\{http:\/\/schemas\.openxmlformats\.org\/wordprocessingml\/2006\/main\}/g, 'w:')
      .trim();
    return `${names.get(file) ?? file}: ${message}`;
  });
}
