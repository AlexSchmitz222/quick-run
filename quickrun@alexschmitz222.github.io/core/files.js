// SPDX-License-Identifier: GPL-2.0-or-later
//
// File and folder search: combines the desktop's file index with a shallow
// file system scan, filters and ranks the rows and builds result rows; path
// navigation for input starting with / or ~. The actual index query, scan and
// directory listing come from the adapter (platform.files).
//
// Pure ES module (no gi:// imports): runs under GJS and node.

import {_} from './i18n.js';
import {displayPath, isNoise, rankScore, splitPath} from './fileQuery.js';

const MAX_RESULTS = 12;

// File indexes (GNOME LocalSearch, KDE Baloo) skip folders containing .git, i.e.
// every code project. A shallow scan for folders runs alongside to find those.
const SHALLOW_DEPTH = 4;

function dirname(path) {
    const i = path.replace(/\/$/, '').lastIndexOf('/');
    return i <= 0 ? '/' : path.slice(0, i);
}

function basename(path) {
    return path.replace(/\/$/, '').split('/').pop() || '/';
}

export class FileFinder {
    /** @param {import('./platform.js').Platform} platform */
    constructor(platform) {
        this._p = platform;
    }

    get _home() {
        return this._p.files.home;
    }

    /** Result row for a file or folder. */
    result(path, isDir, score, {completion = null} = {}) {
        const files = this._p.files;
        return {
            id: `file:${path}`,
            title: basename(path),
            subtitle: `${isDir ? _('Folder') : _('File')}  ·  ${displayPath(dirname(path), this._home)}`,
            icon: files.icon(path, isDir),
            score,
            activate: () => files.open(path),
            activateAlt: () => files.showInFolder(path),
            completion, // popup: Tab puts this into the entry
            section: 'files',
            copy: path,
        };
    }

    /**
     * @param {string} text - words that must all appear in the file name
     * @param {'files'|'folders'|'any'} kind
     * @param {number} baseScore - results get baseScore … baseScore+10
     */
    async search(text, kind, baseScore, cancellable) {
        if (!text.trim())
            return [];
        const files = this._p.files;
        const showHidden = this._p.settings.get('files-show-hidden');
        let rows;
        try {
            const [indexed, shallow] = await Promise.all([
                files.queryIndex(text, kind, {excludeNoise: !showHidden}, cancellable),
                kind !== 'files' ? files.find(text, 'folders', SHALLOW_DEPTH, cancellable) : [],
            ]);
            rows = indexed ?? await files.find(text, kind, 6, cancellable);
            const seen = new Set(rows.map(r => r.path));
            rows = [...rows, ...shallow.filter(r => !seen.has(r.path))];
        } catch (e) {
            if (!this._p.isCancelled(cancellable))
                console.warn(`[Quick Run] file search: ${e.message}`);
            return [];
        }
        const now = Date.now();
        return rows
            .filter(r => showHidden || !isNoise(r.path, this._home))
            .map(r => ({...r, rank: rankScore(r, text, now)}))
            .sort((a, b) => b.rank - a.rank)
            .slice(0, MAX_RESULTS)
            .map(r => this.result(r.path, r.isDir, baseScore + r.rank * 10));
    }

    /** "/usr/sh" or "~/Doc": entries of the directory containing the partial name. */
    async listPath(input, cancellable) {
        const {dir, partial} = splitPath(input, this._home);
        let entries;
        try {
            entries = await this._p.files.listDir(dir, cancellable);
        } catch (e) {
            if (!this._p.isCancelled(cancellable))
                console.debug(`[Quick Run] list ${dir}: ${e.message}`);
            return [];
        }
        const lp = partial.toLowerCase();
        const showHidden = partial.startsWith('.');
        const results = entries
            .filter(e => (showHidden || !e.hidden) && e.name.toLowerCase().includes(lp))
            .map(e => ({...e, sort: (e.name.toLowerCase().startsWith(lp) ? 2 : 0) + (e.isDir ? 1 : 0)}))
            .sort((a, b) => b.sort - a.sort || a.name.localeCompare(b.name))
            .slice(0, MAX_RESULTS)
            .map((e, idx) => {
                const path = `${dir.replace(/\/$/, '')}/${e.name}`;
                const shown = displayPath(path, this._home);
                return this.result(path, e.isDir, 100 - idx * 0.1,
                    {completion: e.isDir ? `${shown}/` : shown});
            });

        // the directory itself as first entry (open it)
        if (!partial && this._p.files.isDir(dir)) {
            const self = this.result(dir.replace(/\/$/, '') || '/', true, 101);
            self.title = displayPath(dir, this._home);
            self.subtitle = _('Open folder');
            results.unshift(self);
        }
        return results;
    }
}
