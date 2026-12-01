// SPDX-License-Identifier: GPL-2.0-or-later
//
// Test helpers for the core tests (node --test). check() collects every mismatch
// so one run shows all failures instead of stopping at the first.

import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

export const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const EXT = join(REPO, 'quickrun@alexschmitz222.github.io');
export const CORE = join(EXT, 'core');

export function checker() {
    const failures = [];
    const check = (label, got, want) => {
        const g = JSON.stringify(got), w = JSON.stringify(want);
        if (g !== w)
            failures.push(`${label}: got ${g}, expected ${w}`);
    };
    return {check, done: () => assert.deepEqual(failures, [])};
}

/** Contents of a file as Uint8Array, or null if it does not exist. */
export function readBytes(path) {
    return existsSync(path) ? new Uint8Array(readFileSync(path)) : null;
}
