// SPDX-License-Identifier: GPL-2.0-or-later
//
// File and folder search backed by GNOME LocalSearch (the index Nautilus uses),
// with a `find` fallback, plus path navigation for input starting with / or ~.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {_, format} from './i18n.js';
import {
    buildSparql, displayPath, isNoise, parseSparqlOutput, rankScore, splitPath, uriToPath,
} from './fileQuery.js';

const HOME = GLib.get_home_dir();
const MAX_RESULTS = 12;
const SHALLOW_DEPTH = 4;

Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async');
Gio._promisify(Gio.File.prototype, 'enumerate_children_async');
Gio._promisify(Gio.FileEnumerator.prototype, 'next_files_async');
Gio._promisify(Gio.DBusConnection.prototype, 'call');

async function run(argv, cancellable) {
    const proc = Gio.Subprocess.new(argv, Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
    const cancelId = cancellable?.connect(() => proc.force_exit());
    try {
        const [stdout] = await proc.communicate_utf8_async(null, null);
        return stdout ?? '';
    } finally {
        if (cancelId)
            cancellable.disconnect(cancelId);
    }
}

function launchUri(uri) {
    try {
        Gio.AppInfo.launch_default_for_uri(uri, global.create_app_launch_context(0, -1));
    } catch (e) {
        Main.notifyError('Quick Run', `${format(_('Could not open: %s'), uri)}\n${e.message}`);
    }
}

/** Opens the file manager with the item selected (org.freedesktop.FileManager1). */
function showInFolder(uri) {
    Gio.DBus.session.call(
        'org.freedesktop.FileManager1', '/org/freedesktop/FileManager1',
        'org.freedesktop.FileManager1', 'ShowItems',
        new GLib.Variant('(ass)', [[uri], '']), null, Gio.DBusCallFlags.NONE, -1, null)
        .catch(() => launchUri(Gio.File.new_for_uri(uri).get_parent()?.get_uri() ?? uri));
}

function iconFor(path, isDir) {
    if (isDir) {
        // special folders get their own icons
        const special = {
            [GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOCUMENTS)]: 'folder-documents',
            [GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOWNLOAD)]: 'folder-download',
            [GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_MUSIC)]: 'folder-music',
            [GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_PICTURES)]: 'folder-pictures',
            [GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_VIDEOS)]: 'folder-videos',
            [GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DESKTOP)]: 'user-desktop',
            [HOME]: 'user-home',
        };
        return new Gio.ThemedIcon({names: [special[path] ?? 'folder', 'folder']});
    }
    const [type] = Gio.content_type_guess(path, null);
    return Gio.content_type_get_icon(type);
}

export function fileResult(path, isDir, score, {completion = null} = {}) {
    const file = Gio.File.new_for_path(path);
    const uri = file.get_uri();
    const name = file.get_basename();
    const parent = displayPath(GLib.path_get_dirname(path), HOME);
    return {
        id: `file:${uri}`,
        title: name,
        subtitle: `${isDir ? _('Folder') : _('File')}  ·  ${parent}`,
        icon: iconFor(path, isDir),
        score,
        activate: () => launchUri(uri),
        activateAlt: () => showInFolder(uri),
        completion, // popup: Tab puts this into the entry
        section: 'files',
        copy: path,
    };
}

export class FileSearch {
    constructor(settings) {
        this._settings = settings;
        this._sparql = GLib.find_program_in_path('tinysparql');
    }

    _keep(path) {
        return this._settings.get_boolean('files-show-hidden') || !isNoise(path, HOME);
    }

    /**
     * @param {string} text - words that must all appear in the file name
     * @param {'files'|'folders'|'any'} kind
     * @param {number} baseScore - results get baseScore … baseScore+10
     */
    async search(text, kind, baseScore, cancellable) {
        if (!text.trim())
            return [];
        let rows;
        try {
            // LocalSearch skips every folder that contains .git (its default
            // "ignored-directories-with-content"), i.e. all code projects. A shallow
            // find for folders runs alongside (~10 ms) so those are found too.
            const [indexed, shallow] = await Promise.all([
                this._sparql ? this._searchIndex(text, kind, cancellable) : null,
                kind !== 'files' ? this._searchFind(text, 'folders', cancellable, SHALLOW_DEPTH) : [],
            ]);
            rows = indexed ?? await this._searchFind(text, kind, cancellable);
            const seen = new Set(rows.map(r => r.path));
            rows.push(...shallow.filter(r => !seen.has(r.path)));
        } catch (e) {
            if (!cancellable?.is_cancelled())
                console.warn(`[Quick Run] file search: ${e.message}`);
            return [];
        }
        const now = Date.now();
        return rows
            .filter(r => this._keep(r.path))
            .map(r => ({...r, rank: rankScore(r, text, now)}))
            .sort((a, b) => b.rank - a.rank)
            .slice(0, MAX_RESULTS)
            .map(r => fileResult(r.path, r.isDir, baseScore + r.rank * 10));
    }

    async _searchIndex(text, kind, cancellable) {
        const out = await run([this._sparql, 'query', '--dbus-service', 'org.freedesktop.LocalSearch3',
            buildSparql(text, kind, {excludeNoise: !this._settings.get_boolean('files-show-hidden')})], cancellable);
        if (!out.includes('Results:'))
            return null; // service not running → fall back to find
        return parseSparqlOutput(out).map(r => ({...r, path: uriToPath(r.uri)}));
    }

    async _searchFind(text, kind, cancellable, maxDepth = 6) {
        const words = text.split(/\s+/).filter(Boolean);
        const argv = ['timeout', '3', 'find', HOME, '-mindepth', '1', '-maxdepth', String(maxDepth),
            '(', '-name', '.*', '-o', '-name', 'snap', '-o', '-name', 'node_modules', ')', '-prune', '-o'];
        if (kind === 'folders')
            argv.push('-type', 'd');
        else if (kind === 'files')
            argv.push('-type', 'f');
        for (const w of words)
            argv.push('-iname', `*${w.replace(/[*?[\]\\]/g, '\\$&')}*`);
        argv.push('-printf', '%y\t%T@\t%p\n');
        const out = await run(argv, cancellable);
        return out.split('\n').filter(Boolean).slice(0, 2000).map(line => {
            const [type, mtime, path] = line.split('\t');
            return {path, isDir: type === 'd', mtime: parseFloat(mtime) * 1000};
        });
    }

    /** "/usr/sh" or "~/Doc": entries of the directory starting with the partial name. */
    async listPath(input, cancellable) {
        const {dir, partial} = splitPath(input, HOME);
        const dirFile = Gio.File.new_for_path(dir);
        let entries = [];
        try {
            const en = await dirFile.enumerate_children_async(
                'standard::name,standard::type,standard::is-hidden',
                Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, cancellable);
            for (;;) {
                const infos = await en.next_files_async(200, GLib.PRIORITY_DEFAULT, cancellable);
                if (infos.length === 0)
                    break;
                entries.push(...infos);
                if (entries.length > 5000)
                    break;
            }
        } catch (e) {
            if (!cancellable?.is_cancelled())
                console.debug(`[Quick Run] list ${dir}: ${e.message}`);
            return [];
        }
        const lp = partial.toLowerCase();
        const showHidden = partial.startsWith('.');
        const results = entries
            .filter(i => (showHidden || !i.get_is_hidden()) && i.get_name().toLowerCase().includes(lp))
            .map(i => {
                const name = i.get_name();
                const isDir = i.get_file_type() === Gio.FileType.DIRECTORY;
                const prefix = name.toLowerCase().startsWith(lp) ? 1 : 0;
                return {name, isDir, sort: prefix * 2 + (isDir ? 1 : 0)};
            })
            .sort((a, b) => b.sort - a.sort || a.name.localeCompare(b.name))
            .slice(0, MAX_RESULTS)
            .map((e, idx) => {
                const path = GLib.build_filenamev([dir, e.name]);
                const shown = displayPath(path, HOME);
                return fileResult(path, e.isDir, 100 - idx * 0.1,
                    {completion: e.isDir ? `${shown}/` : shown});
            });

        // the directory itself as first entry (open it)
        if (!partial && GLib.file_test(dir, GLib.FileTest.IS_DIR)) {
            const self = fileResult(dir.replace(/\/$/, '') || '/', true, 101);
            self.title = displayPath(dir, HOME);
            self.subtitle = _('Open folder');
            results.unshift(self);
        }
        return results;
    }
}
