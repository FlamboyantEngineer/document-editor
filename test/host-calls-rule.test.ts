// DOCE-HOST-1.29: the `ui/host-calls` lint rule refuses an adapter call outside hostResult().

import path from 'node:path';
import { ESLint } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import local from '../eslint-rules/index.js';

const root = path.resolve(import.meta.dirname, '..');

const eslint = new ESLint({
  cwd: root,
  overrideConfigFile: true,
  overrideConfig: [
    {
      files: ['**/*.ts'],
      languageOptions: {
        parser: tseslint.parser,
        parserOptions: {
          projectService: {
            allowDefaultProject: ['src/components/host-calls-fixture/*.ts'],
            defaultProject: 'tsconfig.json',
          },
          tsconfigRootDir: root,
        },
      },
      plugins: { ui: local },
      rules: { 'ui/host-calls': 'error' },
    },
  ],
});

const PRELUDE = `import type { EditorHost } from '../../host/index.js';
import { hostResult, type HostCall } from '../../host/host-result.js';
declare const host: EditorHost;
`;

/** The rule's messages for a module of `src/components/` holding `body`. */
async function lint(body: string): Promise<string[]> {
  const filePath = path.join(root, 'src/components/host-calls-fixture/host-calls-fixture.ts');
  const [result] = await eslint.lintText(`${PRELUDE}${body}\n`, { filePath });
  return (result?.messages ?? []).map((message) => message.ruleId ?? message.message);
}

// The first lint loads the library's TypeScript program.
describe('ui/host-calls (DOCE-HOST-1.29)', { timeout: 60_000 }, () => {
  it('accepts an adapter call made by hostResult', async () => {
    expect(
      await lint(`export const loaded = hostResult(() => host.documents.load('a'));
export const found = hostResult(async () => {
  const result = await host.documents.load('a');
  return result;
});`),
    ).toEqual([]);
  });

  it('refuses an awaited, chained or caught adapter call', async () => {
    expect(
      await lint(`export async function load() {
  await host.documents.load('a');
  void host.documents.load('b').then(() => undefined);
  void host.documents.load('c').catch(() => null);
}`),
    ).toEqual(['ui/host-calls', 'ui/host-calls', 'ui/host-calls']);
  });

  it('refuses a destructured or bound adapter method', async () => {
    expect(
      await lint(`const { load } = host.documents;
export const first = load('a');
export const second = host.documents.load.call(host.documents, 'b');`),
    ).toEqual(['ui/host-calls', 'ui/host-calls']);
  });

  it('refuses a HostCall called anywhere but hostResult', async () => {
    expect(
      await lint(`export function run(call: HostCall<number>) {
  return call();
}`),
    ).toEqual(['ui/host-calls']);
  });

  it('accepts an adapter method that hands its call on to the adapter it wraps', async () => {
    expect(
      await lint(`import type { DocumentStoreAdapter } from '../../host/index.js';
export const wrapped: DocumentStoreAdapter = {
  ...host.documents,
  load: (id, signal) => host.documents.load(id, signal),
  async save(id, save) {
    return host.documents.save(id, save);
  },
};`),
    ).toEqual([]);
  });

  it('leaves synchronous adapter methods alone', async () => {
    expect(await lint(`export const person = host.identity.currentPerson();`)).toEqual([]);
  });
});
