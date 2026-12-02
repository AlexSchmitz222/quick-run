// SPDX-License-Identifier: GPL-2.0-or-later
//
// A platform adapter without any desktop: records every call. It shows what a
// new frontend (e.g. KDE) has to provide – see core/platform.js – and lets the
// whole engine run under node.

import {readFileSync} from 'node:fs';
import {join} from 'node:path';

import {EXT} from './helpers.mjs';

/** Default settings, read from the GSettings schema so tests and extension agree. */
export function schemaDefaults() {
    const xml = readFileSync(join(EXT, 'schemas', 'org.gnome.shell.extensions.quick-run.gschema.xml'), 'utf8');
    const decode = t => t.replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&')
        .replace(/^<!\[CDATA\[|\]\]>$/g, '');
    const defaults = {};
    for (const m of xml.matchAll(/<key name="([^"]+)"[^>]*>\s*<default>([\s\S]*?)<\/default>/g)) {
        const raw = decode(m[2].trim());
        let value;
        if (raw === 'true' || raw === 'false')
            value = raw === 'true';
        else if (raw.startsWith('['))
            value = JSON.parse(raw.replace(/'/g, '"'));
        else
            value = raw.replace(/^'|'$/g, '');
        defaults[m[1]] = value;
    }
    return defaults;
}

/**
 * @param {object} [opts]
 * @param {object} [opts.settings] - overrides of the schema defaults
 * @param {Array<{id, terms, name?}>} [opts.apps]
 * @param {Array} [opts.indexRows] - rows the file index returns (null = no index)
 * @param {Array} [opts.findRows] - rows the file system scan returns
 * @param {Object<string, Array>} [opts.dirs] - directory listings
 * @param {object} [opts.emojiIndex] - core EmojiIndex or null
 * @param {Array} [opts.players] - MPRIS players
 * @param {string[]} [opts.programs] - executables "on PATH"
 * @param {string[]} [opts.uriSchemes] - URI schemes with a handler
 */
export function fakePlatform(opts = {}) {
    const calls = [];
    const log = (name, ...args) => calls.push([name, ...args]);
    const settings = {...schemaDefaults(), ...opts.settings};
    const apps = opts.apps ?? [];
    return {
        calls,
        settingsStore: settings,
        settings: {
            get: key => {
                if (!(key in settings))
                    throw new Error(`unknown setting ${key}`);
                return settings[key];
            },
            set: (key, value) => {
                settings[key] = value;
                log('settings.set', key, value);
            },
        },
        isCancelled: c => Boolean(c?.cancelled),
        onCancelled: () => {},
        copy: text => log('copy', text),
        paste: text => log('paste', text),
        open: uri => log('open', uri),
        spawn: argv => log('spawn', argv),
        hasProgram: name => (opts.programs ?? ['ptyxis']).includes(name),
        hasUriHandler: scheme => (opts.uriSchemes ?? []).includes(scheme),
        system: Object.fromEntries(['lock', 'suspend', 'logout', 'reboot', 'powerOff']
            .map(a => [a, () => log('system', a)])),
        apps: {
            entries: () => apps.map(({id, terms}) => ({id, terms})),
            nativeSearch: () => [],
            info: id => {
                const app = apps.find(a => a.id === id);
                return app ? {name: app.name ?? id, description: '', icon: 'app-icon',
                    activate: () => log('launch', id)} : null;
            },
            iconFor: () => null,
        },
        files: {
            home: '/home/u',
            queryIndex: async () => opts.indexRows ?? null,
            find: async (text, kind, depth) => {
                log('find', text, kind, depth);
                return opts.findRows ?? [];
            },
            listDir: async dir => {
                if (!(dir in (opts.dirs ?? {})))
                    throw new Error(`no such directory ${dir}`);
                return opts.dirs[dir];
            },
            isDir: path => path.replace(/\/$/, '') + '/' in (opts.dirs ?? {}) || path in (opts.dirs ?? {}),
            icon: (path, isDir) => (isDir ? 'folder' : 'file'),
            open: path => log('open-file', path),
            showInFolder: path => log('show-in-folder', path),
        },
        emoji: {
            current: () => opts.emojiIndex ?? null,
            ready: async () => opts.emojiIndex ?? null,
        },
        media: {
            players: async () => opts.players ?? [],
            call: async (busName, action) => log('media', busName, action),
            icon: () => 'player-icon',
        },
    };
}
