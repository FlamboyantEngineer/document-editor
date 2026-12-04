// Oxlint: the anti-slop checks beside ESLint (AGENTS.md "Anti-slop findings", docs/ANTI-SLOP.md).
// The Cloudflare preset is the base; the vendored anti-slop plugin (tools/oxlint/anti-slop) adds the
// rules the preset lacks. A rule ESLint already enforces is off here, so each finding has one owner.
// `npm run lint:oxlint` runs it through scripts/oxlint-ratchet.mjs, which holds the existing findings
// to the counts in tools/oxlint/baseline.json and fails on any new one.
import cloudflare from '@cloudflare/oxlint-config';
import { defineConfig, type DummyRuleMap } from 'oxlint';

const VITEST_FILES = [
  'src/**/*.test.{ts,tsx}',
  'labs/src/**/*.test.{ts,tsx}',
  'test/**/*.test.{ts,tsx}',
];
const PLAYWRIGHT_FILES = ['e2e/**/*.spec.ts'];

// Rules ESLint already enforces on the same files (eslint.config.js, the shared base config and the
// React Compiler rules): off here, so a finding is reported once.
const OWNED_BY_ESLINT = [
  'constructor-super',
  'for-direction',
  'getter-return',
  'no-array-constructor',
  'no-async-promise-executor',
  'no-case-declarations',
  'no-class-assign',
  'no-compare-neg-zero',
  'no-cond-assign',
  'no-const-assign',
  'no-constant-binary-expression',
  'no-constant-condition',
  'no-control-regex',
  'no-debugger',
  'no-delete-var',
  'no-dupe-class-members',
  'no-dupe-else-if',
  'no-dupe-keys',
  'no-duplicate-case',
  'no-empty',
  'no-empty-character-class',
  'no-empty-pattern',
  'no-empty-static-block',
  'no-ex-assign',
  'no-extra-boolean-cast',
  'no-fallthrough',
  'no-func-assign',
  'no-global-assign',
  'no-import-assign',
  'no-invalid-regexp',
  'no-irregular-whitespace',
  'no-loss-of-precision',
  'no-misleading-character-class',
  'no-new-native-nonconstructor',
  'no-nonoctal-decimal-escape',
  'no-obj-calls',
  'no-prototype-builtins',
  'no-redeclare',
  'no-regex-spaces',
  'no-self-assign',
  'no-setter-return',
  'no-shadow-restricted-names',
  'no-sparse-arrays',
  'no-this-before-super',
  'no-undef',
  'no-unexpected-multiline',
  'no-unreachable',
  'no-unsafe-finally',
  'no-unsafe-negation',
  'no-unsafe-optional-chaining',
  'no-unused-expressions',
  'no-unused-labels',
  'no-unused-private-class-members',
  'no-unused-vars',
  'no-useless-assignment',
  'no-useless-backreference',
  'no-useless-catch',
  'no-useless-escape',
  'no-var',
  'no-with',
  'prefer-const',
  'prefer-promise-reject-errors',
  'prefer-rest-params',
  'prefer-spread',
  'preserve-caught-error',
  'require-yield',
  'use-isnan',
  'valid-typeof',
  // eslint-plugin-react-hooks, the React Compiler's rules included.
  'react/error-boundaries',
  'react/exhaustive-deps',
  'react/globals',
  'react/immutability',
  'react/incompatible-library',
  'react/preserve-manual-memoization',
  'react/purity',
  'react/refs',
  'react/rules-of-hooks',
  'react/set-state-in-effect',
  'react/set-state-in-render',
  'react/static-components',
  'react/unsupported-syntax',
  'react/use-memo',
  // typescript-eslint, rules TS2 to TS11 of docs/CODING-GUIDELINES.md.
  'typescript/ban-ts-comment',
  'typescript/consistent-type-imports',
  'typescript/no-duplicate-enum-values',
  'typescript/no-empty-object-type',
  'typescript/no-explicit-any',
  'typescript/no-extra-non-null-assertion',
  'typescript/no-floating-promises',
  'typescript/no-import-type-side-effects',
  'typescript/no-misused-new',
  'typescript/no-misused-promises',
  'typescript/no-non-null-asserted-optional-chain',
  'typescript/no-non-null-assertion',
  'typescript/no-require-imports',
  'typescript/no-unnecessary-type-constraint',
  'typescript/no-unsafe-declaration-merging',
  'typescript/no-unsafe-function-type',
  'typescript/no-wrapper-object-types',
  'typescript/only-throw-error',
  'typescript/prefer-as-const',
  'typescript/prefer-namespace-keyword',
  'typescript/switch-exhaustiveness-check',
  'typescript/triple-slash-reference',
];

// Preset rules that contradict this repository's conventions, which Prettier, ESLint and the coding
// guidelines already settle.
const CONVENTIONS: DummyRuleMap = {
  // Single-statement branches go without braces; Prettier keeps them unambiguous.
  curly: 'off',
  // Arrays are written `T[]` throughout.
  'typescript/array-type': 'off',
  // ESLint's consistent-type-imports fixes to inline `type` specifiers.
  'import/consistent-type-specifier-style': 'off',
  // ESLint's no-restricted-syntax owns the instanceof that is wrong here (DOM nodes of another
  // window); `instanceof Error` and Yjs item checks are the right narrowing.
  '@nkzw/no-instanceof': 'off',
};

// The anti-slop rules the preset does not supply (its `quality/*` rules carry the others).
const ANTI_SLOP: DummyRuleMap = {
  'anti-slop/no-module-mocking': 'error',
  'anti-slop/no-runtime-typeof': ['error', { allowInTypeGuards: true }],
  'anti-slop/no-unknown-parameters': 'error',
};

const OFF = (names: readonly string[]): DummyRuleMap =>
  Object.fromEntries(names.map((name) => [name, 'off' as const]));

export default defineConfig({
  extends: [cloudflare],
  env: cloudflare.env,
  ignorePatterns: [
    ...cloudflare.ignorePatterns,
    'tools/oxlint/**',
    'dist/**',
    'labs/build/**',
    'coverage/**',
    'reports/**',
    'test-results/**',
    'playwright-report/**',
    '.stryker-tmp/**',
  ],
  jsPlugins: [
    { name: 'anti-slop', specifier: './tools/oxlint/anti-slop/index.ts' },
    { name: 'playwright', specifier: 'eslint-plugin-playwright' },
  ],
  // ESLint's disable comments name ESLint's rules; ESLint reports its own unused ones.
  options: { reportUnusedDisableDirectives: 'off' },
  rules: { ...OFF(OWNED_BY_ESLINT), ...CONVENTIONS, ...ANTI_SLOP },
  overrides: [
    // After the preset's own file overrides, which turn some of the ESLint-owned rules back on.
    { files: ['**/*'], rules: OFF(OWNED_BY_ESLINT) },
    {
      // JavaScript has no type predicate syntax for `allowInTypeGuards` to see: a JSDoc
      // `@returns {value is T}` guard is where its `typeof` checks belong, and TypeScript checks it.
      files: ['**/*.{js,mjs,cjs}'],
      rules: { 'anti-slop/no-runtime-typeof': 'off' },
    },
    {
      // Node scripts and browser test reports print by design.
      files: ['scripts/**', 'e2e/**'],
      rules: { 'no-console': 'off' },
    },
    {
      files: VITEST_FILES,
      rules: {
        // The vitest rules below own focused tests in unit tests, playwright/no-focused-test in
        // browser tests.
        'no-only-tests/no-only-tests': 'off',
        'vitest/no-focused-tests': 'error',
        // Vitest's expect takes a message as its second argument.
        'vitest/valid-expect': ['error', { maxArgs: 2 }],
        // A helper whose name starts with `expect` asserts (docs/TESTING-GUIDELINES.md T27).
        'vitest/expect-expect': ['error', { assertFunctionNames: ['expect', 'expect*'] }],
      },
    },
    {
      files: PLAYWRIGHT_FILES,
      rules: {
        'no-only-tests/no-only-tests': 'off',
        'vitest/require-awaited-expect-poll': 'off',
        'playwright/no-focused-test': 'error',
        'playwright/valid-expect': ['error', { maxArgs: 2 }],
        'playwright/missing-playwright-await': 'error',
        'playwright/expect-expect': ['error', { assertFunctionPatterns: ['^expect[A-Z]'] }],
      },
    },
  ],
});
