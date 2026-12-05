// SPDX-License-Identifier: GPL-2.0-or-later
//
// Loads the emoji index from a JSON cache in ~/.cache, building the cache in a
// background process when it is missing or the ibus dictionaries changed.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {EmojiIndex} from '../core/emoji.js';
import {dictSources} from './emojiDict.js';

export const CACHE_VERSION = 2; // bump when buildEntries() output changes

function readJson(path) {
    try {
        const [, bytes] = GLib.file_get_contents(path);
        return JSON.parse(new TextDecoder().decode(bytes));
    } catch {
        return null;
    }
}

function isCurrent(data) {
    return data?.version === CACHE_VERSION &&
        JSON.stringify(data.sources) === JSON.stringify(dictSources()) &&
        Array.isArray(data.entries) && data.entries.length > 0;
}

export class EmojiStore {
    /** @param {string} extensionPath */
    constructor(extensionPath) {
        this._builder = GLib.build_filenamev([extensionPath, 'gnome', 'emojiBuild.js']);
        this._cache = GLib.build_filenamev([GLib.get_user_cache_dir(), 'quick-run', `emoji-v${CACHE_VERSION}.json`]);
        this._index = null;
        this._pending = null;
        this._failedFor = null;   // dictionaries a build failed for: not tried again on every key
    }

    /** The index if already loaded, else null (and loading starts). */
    get index() {
        if (!this._index)
            this.ready().catch(() => {});
        return this._index;
    }

    /** @returns {Promise<EmojiIndex|null>} null if no emoji data is installed */
    ready() {
        if (this._index)
            return Promise.resolve(this._index);
        this._pending ??= this._load().finally(() => {
            this._pending = null;
        });
        return this._pending;
    }

    async _load() {
        if (dictSources().length === 0)
            return null;
        let data = readJson(this._cache);
        const sources = JSON.stringify(dictSources());
        if (!isCurrent(data)) {
            if (this._failedFor === sources)
                return null;
            await this._build();
            data = readJson(this._cache);
            this._failedFor = isCurrent(data) ? null : sources;
        }
        if (!isCurrent(data))
            return null;
        this._index = new EmojiIndex(data.entries);
        return this._index;
    }

    async _build() {
        const gjs = GLib.find_program_in_path('gjs') ?? GLib.find_program_in_path('gjs-console');
        if (!gjs)
            throw new Error('gjs not found');
        const proc = Gio.Subprocess.new([gjs, '-m', this._builder, this._cache],
            Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_PIPE);
        const [, stderr] = await new Promise((resolve, reject) => {
            proc.communicate_utf8_async(null, null, (p, res) => {
                try {
                    resolve(p.communicate_utf8_finish(res));
                } catch (e) {
                    reject(e);
                }
            });
        });
        if (!proc.get_successful())
            console.warn(`[Quick Run] emoji cache build failed: ${stderr}`);
    }
}
