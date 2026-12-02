// SPDX-License-Identifier: GPL-2.0-or-later
//
// Bilingual app search: which terms an app is found by, and how matches rank.
// The adapter reads the .desktop files and gettext catalogs (freedesktop
// standards, the same on GNOME and KDE) and hands the raw values to appTerms().
//
// Pure ES module (no gi:// imports): runs under GJS and node.

/** .desktop keys whose values are search terms */
export const TERM_KEYS = ['Name', 'GenericName', 'X-GNOME-FullName', 'Keywords'];

/** Locales whose translations are searchable, whatever the UI language. */
export const SEARCH_LOCALES = ['de', 'de_DE', 'en', 'en_US', 'en_GB'];

/** Gettext catalogs to read for apps whose .desktop file carries no translations. */
export const CATALOG_LANGS = ['de', 'en_GB', 'en'];

/** .desktop keys naming the gettext domain (Ubuntu strips translations into language packs). */
export const GETTEXT_DOMAIN_KEYS = ['X-Ubuntu-Gettext-Domain', 'X-GNOME-Gettext-Domain', 'X-KDE-Gettext-Domain'];

/**
 * Search terms of one app.
 * @param {object} app
 * @param {string[]} app.names - names as the desktop shows them (any language)
 * @param {function(string): (string|null)} app.field - raw .desktop value, e.g. 'Name[de]'
 * @param {Array<{lookup: function(string): (string|null)}>} [app.catalogs] - gettext
 *   catalogs of the app's domain (see moLookup.js)
 * @param {string|null} [app.executable] - binary name
 * @returns {string[]} lower-case terms
 */
export function appTerms({names, field, catalogs = [], executable = null}) {
    const words = new Set(names.filter(Boolean));
    const add = v => v?.split(';').forEach(w => w.trim() && words.add(w.trim()));
    for (const key of TERM_KEYS) {
        add(field(key));
        for (const lang of SEARCH_LOCALES)
            add(field(`${key}[${lang}]`)); // translations inside the .desktop file
        for (const catalog of catalogs)
            add(catalog.lookup(field(key))); // translations from language packs
    }
    if (executable)
        words.add(executable.split('/').pop());
    return [...words].map(w => w.toLowerCase());
}

/**
 * Ranks apps for a query: the desktop's own ranking first, merged with
 * bilingual matches (word prefix before plain substring).
 * @param {string} query
 * @param {Array<{id, terms}>} entries
 * @param {string[]} nativeIds - ids from the desktop's app search, best first
 * @returns {string[]} app ids, best first
 */
export function rankApps(query, entries, nativeIds = []) {
    const lq = query.toLowerCase().trim();
    if (!lq)
        return [];
    const words = lq.split(/\s+/);
    const scored = [];
    for (const entry of entries) {
        let best = 0;
        for (const t of entry.terms) {
            if (!words.every(w => t.includes(w)))
                continue;
            const sc = t.startsWith(lq) ? 3 : t.split(/[\s\-_.]+/).some(p => p.startsWith(words[0])) ? 2 : 1;
            best = Math.max(best, sc);
        }
        if (best)
            scored.push([best, entry.id]);
    }
    scored.sort((a, b) => b[0] - a[0]);
    const strong = scored.filter(([sc]) => sc >= 2).map(([, id]) => id);
    const weak = scored.filter(([sc]) => sc < 2).map(([, id]) => id);
    return [...new Set([...nativeIds.slice(0, 3), ...strong, ...nativeIds, ...weak])];
}

/** Literal search: exact, case-insensitive substring of a term; earlier position first. */
export function literalApps(text, entries) {
    const needle = text.toLowerCase();
    return entries
        .map(e => [Math.min(...e.terms.map(t => t.indexOf(needle)).filter(i => i >= 0)), e.id])
        .filter(([pos]) => Number.isFinite(pos))
        .sort((x, y) => x[0] - y[0])
        .map(([, id]) => id);
}
