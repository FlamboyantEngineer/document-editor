#!/usr/bin/env node
import { rmSync } from 'node:fs';

const targets = process.argv.slice(2);
if (targets.some((target) => target !== 'dist')) throw new Error('Only dist may be removed');
rmSync(new URL('../dist/', import.meta.url), { recursive: true, force: true });
