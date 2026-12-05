#!/usr/bin/env node
// Brings the labs up to date, then serves them: installs the dependencies when package-lock.json
// changed since the last install, and builds the labs when one of their sources changed since the
// last build. --dry-run prints those steps without running them or serving.
//   node scripts/start-labs.mjs [--dry-run] [--port $LABS_PORT] [--host 127.0.0.1] [--dir labs]

import { lstatSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { flag, listLabSources, root, runNpm } from './lib/labs.mjs';

const dryRun = flag('dry-run');

// What labs/build is made from. npm rewrites node_modules/.package-lock.json on every install.
// The base library's reference stylesheet comes in with the installed dependencies; the lab
// stylesheets (labs/reference.css, labs/shadcn.css and the partials they bundle) are built into
// labs/build too.
const BUILD_SOURCES = [
  'src',
  'test', // Document fixtures, fonts and shared helpers bundled by the labs.
  'labs/src',
  'labs/reference.css',
  'labs/reference',
  'labs/shadcn.css',
  'labs/shadcn',
  'labs/lab-pages.css',
  'shadcn.css',
  'node_modules/.package-lock.json',
  'package.json',
  'tsconfig.json',
  'scripts/build-labs.mjs',
  'scripts/lib/labs.mjs',
];

function stat(path, follow = true) {
  try {
    return follow ? statSync(path) : lstatSync(path);
  } catch {
    return undefined;
  }
}

/** A folder's own timestamp also covers added and removed entries. */
function changedSince(path, since) {
  const entry = stat(path);
  if (!entry) return false;
  if (entry.mtimeMs > since) return true;
  return (
    entry.isDirectory() && readdirSync(path).some((name) => changedSince(join(path, name), since))
  );
}

function installReason() {
  const installed = stat(join(root, 'node_modules', '.package-lock.json'));
  if (!installed) return 'the dependencies are not installed';
  if (changedSince(join(root, 'package-lock.json'), installed.mtimeMs))
    return 'package-lock.json changed since the last install';
  return undefined;
}

function buildReason() {
  // The main entry dates the build. Its boot and worker entries are built independently.
  const built = stat(join(root, 'labs', 'build', 'document-editor.js'));
  if (!built) return 'the labs are not built';
  const source = BUILD_SOURCES.find((path) => changedSince(join(root, path), built.mtimeMs));
  if (source) return `${source} changed since the last build`;
  const entries = [
    'boot.js',
    'pretext-pagination-worker.js',
    'chrome.js',
    'reference.css',
    'shadcn.css',
    ...listLabSources().map(({ name }) => `${name}.js`),
  ];
  const missing = entries.find((file) => !stat(join(root, 'labs', 'build', file))?.isFile());
  return missing && `labs/build/${missing} is missing`;
}

function run(reason, args) {
  console.log(`npm ${args.join(' ')}: ${reason}`);
  if (dryRun) return;
  try {
    runNpm(args, { cwd: root, stdio: 'inherit' });
  } catch (error) {
    process.exit(
      error instanceof Object && 'status' in error && typeof error.status === 'number'
        ? error.status
        : 1,
    );
  }
}

const install = installReason();
// A linked node_modules belongs to another checkout, which installs it from its own lockfile.
const linked = stat(join(root, 'node_modules'), false)?.isSymbolicLink() ?? false;
const installing = install && !linked;
if (installing) run(install, ['ci']);
else if (install) console.log(`Not installing (${install}): node_modules links elsewhere.`);

const build = installing ? 'the dependencies were installed' : buildReason();
if (build) run(build, ['run', 'build:labs']);

if (!dryRun) await import('./serve-labs.mjs');
else if (!installing && !build) console.log('The labs are up to date.');
