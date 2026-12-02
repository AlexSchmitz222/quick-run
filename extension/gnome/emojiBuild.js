// SPDX-License-Identifier: GPL-2.0-or-later
//
// Builds the emoji JSON cache. Run as a separate process by emojiCache.js:
//   gjs -m emojiBuild.js <output.json>
// so the shell never spends ~0.5 s parsing the ibus dictionaries itself.

import GLib from 'gi://GLib';
import System from 'system';
import {buildEntries, dictSources} from './emojiDict.js';
import {CACHE_VERSION} from './emojiCache.js';

const [out] = ARGV;
if (!out) {
    printerr('usage: gjs -m emojiBuild.js <output.json>');
    System.exit(2);
}
const data = {version: CACHE_VERSION, sources: dictSources(), entries: buildEntries()};
GLib.mkdir_with_parents(GLib.path_get_dirname(out), 0o755);
const tmp = `${out}.tmp`;
GLib.file_set_contents(tmp, JSON.stringify(data));
GLib.rename(tmp, out);
print(`${data.entries.length} emoji → ${out}`);
