// SPDX-License-Identifier: GPL-2.0-or-later
//
// GNOME adapter: reads the CLDR emoji names that ibus ships
// (/usr/share/ibus/dicts/emoji-<lang>.dict) for core/emoji.js.
//
// The .dict files are a serialized GVariant "(sqv)": magic "IBusEmojiData",
// version, and an "av" whose items are
//   ('IBusEmojiData', a{sv}, emoji, uint32 n, <n annotations…>, description, category)
// They are parsed here directly; IBus.EmojiData.load() frees its objects too early in GJS.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {mergeEmojiItems} from '../core/emoji.js';

const DICT_DIRS = ['/usr/share/ibus/dicts', '/usr/local/share/ibus/dicts'];
const LANGS = ['en', 'de'];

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

/** Source files and their mtimes; the cache is rebuilt when they change. */
export function dictSources(langs = LANGS) {
    return langs.map(lang => findDict(lang)).filter(Boolean).map(path => {
        let mtime = 0;
        try {
            mtime = Gio.File.new_for_path(path).query_info('time::modified', 0, null)
                .get_attribute_uint64('time::modified');
        } catch {
            // missing dictionary: no mtime, the cache is rebuilt
        }
        return {path, mtime};
    });
}

/** Reads the dictionaries (slow, ~0.5 s): run this outside the shell (emojiBuild.js). */
export function buildEntries(langs = LANGS) {
    const itemsByLang = {};
    for (const lang of langs) {
        const path = findDict(lang);
        if (path)
            itemsByLang[lang] = parseDict(path);
    }
    return mergeEmojiItems(itemsByLang);
}
