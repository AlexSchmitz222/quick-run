// SPDX-License-Identifier: GPL-2.0-or-later
//
// Emoji search for ":name" queries, using the CLDR emoji names that ibus ships
// (/usr/share/ibus/dicts/emoji-<lang>.dict). English and German are merged so
// ":thumbs" and ":daumen" both work, whatever the UI language.
//
// The .dict files are a serialized GVariant "(sqv)": magic "IBusEmojiData",
// version, and an "av" whose items are
//   ('IBusEmojiData', a{sv}, emoji, uint32 n, <n annotations…>, description, category)
// They are parsed here directly; IBus.EmojiData.load() frees its objects too early in GJS.
//
// Only uses GLib/Gio, so it can be tested with `gjs -m`. lib/emojiCache.js builds
// the JSON cache in a separate process, so the shell never parses the dictionaries.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const DICT_DIRS = ['/usr/share/ibus/dicts', '/usr/local/share/ibus/dicts'];
const LANGS = ['en', 'de'];
const SKIN_TONE = /[\u{1F3FB}-\u{1F3FF}]/u;

function findDict(lang) {
    for (const dir of DICT_DIRS) {
        const path = `${dir}/emoji-${lang}.dict`;
        if (GLib.file_test(path, GLib.FileTest.EXISTS))
            return path;
    }
    return null;
}

/** @returns {Array<{emoji:string, description:string, annotations:string[], category:string}>} */
export function parseDict(path) {
    const [, bytes] = GLib.file_get_contents(path);
    const root = GLib.Variant.new_from_bytes(new GLib.VariantType('(sqv)'), new GLib.Bytes(bytes), false);
    if (root.get_child_value(0).get_string()[0] !== 'IBusEmojiData')
        throw new Error(`${path}: not an ibus emoji dictionary`);
    const list = root.get_child_value(2).get_variant();
    const out = [];
    for (let i = 0; i < list.n_children(); i++) {
        const item = list.get_child_value(i).get_variant();
        const str = k => item.get_child_value(k).get_string()[0];
        const n = item.get_child_value(3).get_uint32();
        const annotations = [];
        for (let a = 0; a < n; a++)
            annotations.push(str(4 + a));
        out.push({
            emoji: str(2),
            annotations,
            description: str(4 + n),
            category: str(5 + n),
        });
    }
    return out;
}

function norm(s) {
    return s.toLowerCase().replace(/[_\-:]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Source files and their mtimes; the cache is rebuilt when they change. */
export function dictSources(langs = LANGS) {
    return langs.map(lang => findDict(lang)).filter(Boolean).map(path => {
        let mtime = 0;
        try {
            mtime = Gio.File.new_for_path(path).query_info('time::modified', 0, null)
                .get_attribute_uint64('time::modified');
        } catch {}
        return {path, mtime};
    });
}

/** Reads the dictionaries (slow, ~0.5 s): run this outside the shell. */
export function buildEntries(langs = LANGS) {
    const byEmoji = new Map();
    for (const lang of langs) {
        const path = findDict(lang);
        if (!path)
            continue;
        for (const it of parseDict(path)) {
            let e = byEmoji.get(it.emoji);
            if (!e) {
                e = {emoji: it.emoji, names: {}, terms: new Set(), skinTone: SKIN_TONE.test(it.emoji)};
                byEmoji.set(it.emoji, e);
            }
            e.names[lang] = it.description;
            e.terms.add(norm(it.description));
            it.annotations.forEach(a => e.terms.add(norm(a)));
        }
    }
    // "♥" and "♥️" (with U+FE0F) are the same emoji in text and color
    // presentation: merge them and keep the color form.
    const merged = new Map();
    for (const e of byEmoji.values()) {
        const key = e.emoji.replace(/\uFE0F/g, '');
        const prev = merged.get(key);
        if (!prev) {
            merged.set(key, e);
            continue;
        }
        const fe0f = x => (x.emoji.match(/\uFE0F/g) ?? []).length;
        const [keep, drop] = fe0f(e) > fe0f(prev) ? [e, prev] : [prev, e];
        drop.terms.forEach(t => keep.terms.add(t));
        keep.names = {...drop.names, ...keep.names};
        merged.set(key, keep);
    }
    return [...merged.values()].map(e => ({...e, terms: [...e.terms].filter(Boolean)}));
}

export class EmojiIndex {
    /** @param {object[]} entries - from buildEntries() or the JSON cache */
    constructor(entries) {
        this._entries = entries;
    }

    get size() {
        return this._entries.length;
    }

    /**
     * @param {string} query - without the leading ':'
     * @param {object} [opts]
     * @param {number} [opts.limit]
     * @param {boolean} [opts.skinTones] - include skin-tone variants
     * @returns {Array<{emoji:string, names:{en?:string, de?:string}, rank:number}>}
     */
    search(query, {limit = 30, skinTones = false} = {}) {
        const q = norm(query);
        if (!q)
            return [];
        const words = q.split(' ');
        const wantSkin = skinTones || /skin|haut/.test(q);
        const hits = [];
        for (const e of this._entries) {
            if (e.skinTone && !wantSkin)
                continue;
            let best = 0;
            for (const t of e.terms) {
                let s = 0;
                if (t === q)
                    s = 100;
                else if (t.startsWith(q))
                    s = 80 - Math.min(t.length - q.length, 20) * 0.5;
                else if (words.every(w => t.split(' ').some(p => p.startsWith(w))))
                    s = 60;
                else if (words.every(w => t.includes(w)))
                    s = 30;
                if (s > best)
                    best = s;
            }
            if (best > 0) {
                // the official name counts more than a loose keyword
                const names = Object.values(e.names).map(norm);
                const bonus = names.includes(q) ? 25 : names.some(n => n.startsWith(q)) ? 10 : 0;
                hits.push({emoji: e.emoji, names: e.names, rank: best + bonus});
            }
        }
        // stable tie-break: shorter emoji sequences (base forms) first
        hits.sort((a, b) => b.rank - a.rank || a.emoji.length - b.emoji.length);
        return hits.slice(0, limit);
    }

    lookup(emoji) {
        return this._entries.find(e => e.emoji === emoji) ?? null;
    }
}
