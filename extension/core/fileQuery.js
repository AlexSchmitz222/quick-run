// SPDX-License-Identifier: GPL-2.0-or-later
//
// File/folder search: query parsing, SPARQL building, output parsing, ranking.
// Pure JS, testable with `gjs -m`.

// Prefix words (English and German). "kind": files | folders | any
const PREFIXES = [
    [/^(?:files?|dateien|datei|dokumente?)\s+(.+)$/is, 'files'],
    [/^(?:folders?|ordner|dirs?|directory|verzeichnisse?)\s+(.+)$/is, 'folders'],
    [/^(?:find|finde|such|suche|search)\s+(.+)$/is, 'any'],
];

/**
 * @returns {null | {mode:'path', path:string}
 *                 | {mode:'index', kind:'files'|'folders'|'any', text:string, explicit:boolean}}
 */
export function parseFileQuery(q) {
    const s = q.trim();
    if (/^(~|\/)/.test(s))
        return {mode: 'path', path: s};
    for (const [re, kind] of PREFIXES) {
        const m = re.exec(s);
        if (m)
            return {mode: 'index', kind, text: unquote(m[1]), explicit: true};
    }
    return null;
}

export function unquote(s) {
    const t = s.trim();
    const m = /^"(.*?)"?$/s.exec(t);
    return m && t.length > 1 ? m[1] : t;
}

function sparqlString(s) {
    return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ')}"`;
}

// URL fragments excluded in the index query (see also isNoise)
const NOISE_PARTS = ['/.', '/snap/', '/node_modules/', '/__pycache__/', '/site-packages/'];

/** Filename contains every word (case-insensitive). */
export function buildSparql(text, kind, {limit = 300, excludeNoise = true} = {}) {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    const filters = words.map(w => `CONTAINS(LCASE(?name), ${sparqlString(w)})`).join(' && ');
    // the folder type sits on the information element stored as the file
    const isFolder = '?ie nie:isStoredAs ?f ; a nfo:Folder';
    const kindFilter = kind === 'folders' ? `FILTER EXISTS { ${isFolder} }`
        : kind === 'files' ? `FILTER NOT EXISTS { ${isFolder} }` : '';
    return 'SELECT ?url ?dir ?mtime WHERE { ' +
        '?f a nfo:FileDataObject ; nie:url ?url ; nfo:fileName ?name . ' +
        `${kindFilter} ` +
        'OPTIONAL { ?f nfo:fileLastModified ?mtime } ' +
        `BIND(EXISTS { ${isFolder} } AS ?dir) ` +
        `FILTER (${filters || 'true'}) ` +
        (excludeNoise ? `FILTER (${NOISE_PARTS.map(n => `!CONTAINS(?url, "${n}")`).join(' && ')}) ` : '') +
        `} LIMIT ${limit}`;
}

/** Parses `tinysparql query` output: "  file:///…, true, 2026-…Z" per line. */
export function parseSparqlOutput(out) {
    const rows = [];
    for (const line of out.split('\n')) {
        const m = /^\s*(file:\/\/\S+), (true|false|\(null\)), (.*)$/.exec(line);
        if (!m)
            continue;
        const t = Date.parse(m[3]);
        rows.push({uri: m[1], isDir: m[2] === 'true', mtime: Number.isFinite(t) ? t : 0});
    }
    return rows;
}

export function uriToPath(uri) {
    try {
        return decodeURIComponent(uri.replace(/^file:\/\//, ''));
    } catch {
        return uri.replace(/^file:\/\//, '');
    }
}

const NOISE = /\/(?:\.[^/]+|snap|node_modules|__pycache__|site-packages|\.cache)\//;

/** Hidden folders, snap data, node_modules etc. are noise for a launcher. */
export function isNoise(path, home) {
    const rel = path.startsWith(home) ? path.slice(home.length) : path;
    return NOISE.test(`${rel}/`) || /\/\.[^/]+$/.test(rel);
}

/**
 * Score 0…1: name prefix > word start > substring; shallow and recent first.
 * @param {{path:string, isDir:boolean, mtime:number}} row
 */
export function rankScore(row, text, now = Date.now()) {
    const name = row.path.slice(row.path.lastIndexOf('/') + 1).toLowerCase();
    const q = text.toLowerCase().trim();
    let s = 0;
    if (name === q)
        s = 1;
    else if (name.startsWith(q))
        s = 0.8;
    else if (name.split(/[\s\-_.()]+/).some(p => p.startsWith(q.split(/\s+/)[0])))
        s = 0.6;
    else
        s = 0.4;
    const depth = row.path.split('/').length;
    s -= Math.min(depth, 12) * 0.01;
    const ageDays = row.mtime ? (now - row.mtime) / 86400000 : 3650;
    s += ageDays < 7 ? 0.05 : ageDays < 90 ? 0.02 : 0;
    return s;
}

/** For path mode: split "~/Doc" into directory "~/" and partial name "Doc". */
export function splitPath(input, home) {
    let p = input.replace(/^~(?=\/|$)/, home);
    if (p === home)
        p += '/';
    const slash = p.lastIndexOf('/');
    return {dir: p.slice(0, slash + 1) || '/', partial: p.slice(slash + 1)};
}

export function displayPath(path, home) {
    return path.startsWith(home) ? `~${path.slice(home.length)}` : path;
}
