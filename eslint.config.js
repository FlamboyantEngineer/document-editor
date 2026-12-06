import { createBaseConfig, ENUM_SYNTAX } from '@flamboyantengineer/ui-components/tooling/eslint';
import jestDom from 'eslint-plugin-jest-dom';
import reactHooks from 'eslint-plugin-react-hooks';
import testingLibrary from 'eslint-plugin-testing-library';
import tseslint from 'typescript-eslint';
import local from './eslint-rules/index.js';

const STYLING_PACKAGES = [
  { group: ['@heroui/*', 'tailwindcss', 'tailwind-*', 'tailwind-merge', 'tailwind-variants'] },
  { group: ['styled-components', '@emotion/*', '@stitches/*', '@vanilla-extract/*', 'goober'] },
  { group: ['@linaria/*', 'styled-jsx', 'jss', 'react-jss', 'clsx', 'classnames'] },
];

// The React Compiler's rule set, every rule at error: code the compiler cannot optimise fails lint.
const REACT_COMPILER_RULES = Object.fromEntries(
  Object.keys(reactHooks.configs['recommended-latest'].rules).map((rule) => [rule, 'error']),
);

// Controls come from the base component library, never from React Aria directly (specs/HOST-ADAPTERS.md).
// The base library's root entry re-exports every component; import a component entry or `./core`
// (S7), so a consumer bundles only what the editor uses.
const UI_ROOT_ENTRY = {
  name: '@flamboyantengineer/ui-components',
  message: 'Import from a component entry or @flamboyantengineer/ui-components/core (S7).',
};

const ARIA_PACKAGES = {
  group: [
    'react-aria',
    'react-aria/*',
    'react-aria-components',
    'react-aria-components/*',
    'react-stately',
    'react-stately/*',
    '@react-aria/*',
    '@react-stately/*',
    '@react-types/*',
    '@internationalized/*',
  ],
  message:
    'Build controls from @flamboyantengineer/ui-components instead of React Aria (DOCE-ARCH-1.2).',
};

const STORAGE_GLOBALS = ['localStorage', 'sessionStorage'].map((name) => ({
  name,
  message: 'Persist through the host storage adapter (DOCE-HOST-1.4).',
}));

// Components listen, look up and measure in their own element's document and window, which is a
// frame's or a popup window's when they render there (specs/PORTAL.md, UIC-PORTAL-1.7).
const STORAGE_PROPERTIES = ['localStorage', 'sessionStorage'].map((property) => ({
  object: 'window',
  property,
  message: 'Persist through the host storage adapter (DOCE-HOST-1.4).',
}));

const OWNER_WINDOW_GLOBALS = [
  'document',
  'window',
  'getComputedStyle',
  'requestAnimationFrame',
  'cancelAnimationFrame',
].map((name) => ({
  name,
  message:
    "Read it from the component's own element: getOwnerDocument or getOwnerWindow (src/utils/owner-window.ts).",
}));

const TYPED_FILES = [
  'src/**/*.{ts,tsx}',
  'labs/src/**/*.{ts,tsx}',
  'test/**/*.{ts,tsx}',
  'e2e/**/*.ts',
  '*.config.ts',
];
// Vitest and Playwright load their configuration through its default export.
const DEFAULT_EXPORT_LOADERS = ['*.config.ts'];

const CONTEXT_PROVIDER_SYNTAX = {
  selector:
    "MemberExpression[property.name='Provider'], JSXMemberExpression[property.name='Provider']",
  message: 'Render a context as `<Context value>`, not `<Context.Provider>` (I5).',
};

// Library source: function components, cross-window node checks, cached formatters.
const SOURCE_SYNTAX = [
  {
    // A component's props are plain members, as in the guidelines' examples (N4).
    selector:
      'TSInterfaceDeclaration[id.name=/Props$/] > TSInterfaceBody > TSPropertySignature[readonly=true]',
    message: 'Props are not marked readonly (N4).',
  },
  {
    selector: 'ClassDeclaration',
    message: 'Use function components and plain functions (I1).',
  },
  {
    selector: 'ClassExpression',
    message: 'Use function components and plain functions (I1).',
  },
  {
    // A frame's or a popup window's nodes come from other constructors.
    selector: String.raw`BinaryExpression[operator='instanceof'][right.name=/^(Node|Element|(HTML|SVG)\w*Element)$/]`,
    message:
      'Use isNode, isElement or isHTMLElement (src/utils/is-element.ts), which hold for nodes of any window.',
  },
  {
    // Each call builds a new Intl formatter.
    selector: 'CallExpression[callee.property.name=/^toLocale(Date|Time)?String$/]',
    message:
      'Format through the cached useNumberFormatter or useDateFormatter (src/primitives), or getNumberFormat.',
  },
  ENUM_SYNTAX,
  CONTEXT_PROVIDER_SYNTAX,
];

// Inside a shadow root, `document.activeElement` is the host; read focus through the helpers.
const ACTIVE_ELEMENT_SYNTAX = {
  selector: "MemberExpression[property.name='activeElement']",
  message:
    'Read focus with getComposedActiveElement, isFocused, containsFocus or isFocusLost (src/utils/composed-focus.ts), which see through shadow roots.',
};

export default tseslint.config(
  // The shared rules (ui-components' specs/TOOLING.md): imports, TypeScript rules TS2 to TS11,
  // named exports, and the size and naming limits of library source.
  ...createBaseConfig({
    name: 'document-editor',
    tsconfigRootDir: import.meta.dirname,
    typedFiles: TYPED_FILES,
    defaultExportLoaders: DEFAULT_EXPORT_LOADERS,
    sourceFiles: ['src/**/*.{ts,tsx}'],
    nodeFiles: ['scripts/**/*.mjs', 'eslint-rules/**/*.js', '*.config.{js,mjs,ts}'],
    ignores: [
      'labs/build/',
      'playwright-report/',
      'reports/',
      '.stryker-tmp/',
      'tools/oxlint/anti-slop/',
    ],
    components: true,
  }),
  {
    files: TYPED_FILES,
    rules: { 'no-restricted-syntax': ['error', ENUM_SYNTAX, CONTEXT_PROVIDER_SYNTAX] },
  },
  {
    files: ['src/**/*.{ts,tsx}', 'labs/src/**/*.{ts,tsx}', 'test/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      // The React Compiler's rules, all at error (C7). State an effect sets synchronously renders
      // twice: derive it, or say why the DOM must commit first.
      ...REACT_COMPILER_RULES,
      'no-restricted-imports': ['error', { paths: [UI_ROOT_ENTRY], patterns: [ARIA_PACKAGES] }],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/**/*.test.{ts,tsx}'],
    plugins: { ui: local },
    rules: {
      'ui/no-css-import': 'error',
      'ui/no-static-inline-style': 'error',
      'ui/hook-class-names': 'error',
      'no-restricted-imports': [
        'error',
        { paths: [UI_ROOT_ENTRY], patterns: [...STYLING_PACKAGES, ARIA_PACKAGES] },
      ],
      'no-restricted-globals': ['error', ...STORAGE_GLOBALS],
      'no-restricted-properties': ['error', ...STORAGE_PROPERTIES],
    },
  },
  {
    // Pagination measures in the window its views mount in, never the global one (PG-38).
    files: ['src/pagination/**/*.ts', 'src/utils/**/*.ts'],
    ignores: ['src/**/*.test.ts'],
    rules: {
      'no-restricted-globals': ['error', ...STORAGE_GLOBALS, ...OWNER_WINDOW_GLOBALS],
    },
  },
  {
    files: ['src/components/**/*.{ts,tsx}'],
    ignores: ['src/**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-globals': ['error', ...STORAGE_GLOBALS, ...OWNER_WINDOW_GLOBALS],
      'no-restricted-properties': [
        'error',
        ...STORAGE_PROPERTIES,
        ...['document', 'window'].map((property) => ({
          object: 'globalThis',
          property,
          message:
            "Read it from the component's own element: getOwnerDocument or getOwnerWindow (src/utils/owner-window.ts).",
        })),
      ],
    },
  },
  {
    // Coding guidelines I1 and S4 (docs/CODING-GUIDELINES.md); the shared configuration holds the
    // size and naming limits.
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/**/*.test.{ts,tsx}'],
    plugins: { ui: local },
    rules: {
      'ui/component-imports': 'error',
      'no-restricted-syntax': ['error', ...SOURCE_SYNTAX, ACTIVE_ELEMENT_SYNTAX],
    },
  },
  {
    // Host adapters are called through hostResult(), which reads a throw or a rejection as
    // `unavailable` (specs/HOST-ADAPTERS.md, DOCE-HOST-12). The host's own modules implement them.
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/**/*.test.{ts,tsx}', 'src/host/**'],
    plugins: { ui: local },
    rules: { 'ui/host-calls': 'error' },
  },
  {
    // The focus helpers are where `activeElement` is read.
    files: ['src/utils/composed-focus.ts'],
    rules: { 'no-restricted-syntax': ['error', ...SOURCE_SYNTAX] },
  },
  {
    // Tests query what a reader perceives and act as a reader does (docs/TESTING-GUIDELINES.md).
    files: ['src/**/*.test.{ts,tsx}', 'labs/src/**/*.test.{ts,tsx}', 'test/**/*.{ts,tsx}'],
    ...testingLibrary.configs['flat/react'],
    rules: {
      ...testingLibrary.configs['flat/react'].rules,
      // Events a reader cannot produce through user-event stay on fireEvent.
      'testing-library/prefer-user-event': [
        'error',
        {
          allowedMethods: [
            'scroll',
            'wheel',
            'load',
            'error',
            'dragStart',
            'dragEnter',
            'dragOver',
            'dragLeave',
            'drop',
            'dragEnd',
            'pointerCancel',
            'lostPointerCapture',
            'compositionStart',
            'compositionEnd',
          ],
        },
      ],
      // Components emit hooks only: classes, data attributes and measured properties are their public
      // API (specs/HOOK-CONTRACT.md), so tests read the rendered structure on purpose.
      'testing-library/no-node-access': 'off',
      'testing-library/no-container': 'off',
      'no-restricted-syntax': [
        'error',
        {
          selector: 'CallExpression[callee.property.name=/ByTestId$/]',
          message: 'Query by role, label or text, or by a documented hook, not by test id.',
        },
        {
          selector: 'CallExpression[callee.name=/ByTestId$/]',
          message: 'Query by role, label or text, or by a documented hook, not by test id.',
        },
        ENUM_SYNTAX,
        CONTEXT_PROVIDER_SYNTAX,
      ],
    },
  },
  {
    files: ['src/**/*.test.{ts,tsx}', 'labs/src/**/*.test.{ts,tsx}', 'test/**/*.{ts,tsx}'],
    ...jestDom.configs['flat/recommended'],
    rules: {
      ...jestDom.configs['flat/recommended'].rules,
      // Functional inline styles (positions, measured sizes, --ui-* properties) are hooks checked as
      // written; toHaveStyle compares jsdom's computed style, which resolves those differently.
      'jest-dom/prefer-to-have-style': 'off',
      // aria-valuenow is checked as the attribute string; toHaveValue reads range roles as numbers.
      'jest-dom/prefer-to-have-value': 'off',
    },
  },
);
