// SPDX-License-Identifier: GPL-2.0-or-later
//
// GNOME Shell adapter: implements the platform contract of core/platform.js
// with Gio, Shell, St and Clutter. Everything GNOME-specific that the core
// needs lives here; a KDE frontend would provide the same object.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {_, format} from '../core/i18n.js';
import {CATALOG_LANGS, GETTEXT_DOMAIN_KEYS, appTerms} from '../core/apps.js';
import {buildSparql, parseSparqlOutput, uriToPath} from '../core/fileQuery.js';
import {MoFile} from '../core/moLookup.js';
import {missingMembers} from '../core/platform.js';
import {EmojiStore} from './emojiCache.js';
import {callPlayer, listPlayers} from './mpris.js';
import {icon as namedIcon} from './icons.js';

Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async');
Gio._promisify(Gio.File.prototype, 'enumerate_children_async');
Gio._promisify(Gio.FileEnumerator.prototype, 'next_files_async');
Gio._promisify(Gio.DBusConnection.prototype, 'call');

const HOME = GLib.get_home_dir();
const TERMINAL_CLASSES = /ptyxis|terminal|kgx|console|kitty|alacritty|konsole|tilix|terminator|wezterm|foot|xterm|ghostty/i;
const LOCALE_DIRS = ['/usr/share/locale-langpack', '/usr/share/locale'];

function preview(text, max) {
    const oneLine = text.replace(/\s*\n\s*/g, ' ⏎ ');
    return oneLine.length > max ? `${oneLine.slice(0, max)}…` : oneLine;
}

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

export class GnomePlatform {
    /**
     * @param {Gio.Settings} settings
     * @param {string} extensionPath
     */
    constructor(settings, extensionPath) {
        this._gsettings = settings;
        this._emojiStore = new EmojiStore(extensionPath);
        this._virtualKeyboard = null;
        this._timeouts = new Set();
        this._appEntries = null;
        this._catalogs = new Map();
        this._sparql = GLib.find_program_in_path('tinysparql');
        this._appSys = Shell.AppSystem.get_default();
        this._installedId = this._appSys.connect('installed-changed', () => {
            this._appEntries = null;
        });

        this.settings = {
            get: key => this._gsettings.get_value(key).recursiveUnpack(),
            set: (key, value) => {
                const type = this._gsettings.get_value(key).get_type_string();
                this._gsettings.set_value(key, new GLib.Variant(type, value));
            },
        };
        this.system = {
            lock: () => Main.screenShield?.lock(true),
            suspend: () => this.spawn(['systemctl', 'suspend']),
            logout: () => this.spawn(['gnome-session-quit', '--logout']),
            reboot: () => this.spawn(['gnome-session-quit', '--reboot']),
            powerOff: () => this.spawn(['gnome-session-quit', '--power-off']),
        };
        this.apps = {
            entries: () => this._entries(),
            nativeSearch: q => Shell.AppSystem.search(q).flat(),
            info: id => this._appInfo(id),
            iconFor: text => this._findApp(text)?.get_icon() ?? null,
        };
        this.files = {
            home: HOME,
            queryIndex: (text, kind, opts, c) => this._queryIndex(text, kind, opts, c),
            find: (text, kind, depth, c) => this._find(text, kind, depth, c),
            listDir: (dir, c) => this._listDir(dir, c),
            isDir: path => GLib.file_test(path, GLib.FileTest.IS_DIR),
            icon: (path, isDir) => this._fileIcon(path, isDir),
            open: path => this.open(Gio.File.new_for_path(path).get_uri()),
            showInFolder: path => this._showInFolder(Gio.File.new_for_path(path).get_uri()),
        };
        this.emoji = {
            current: () => this._emojiStore.index,
            ready: () => this._emojiStore.ready(),
        };
        this.media = {
            players: c => listPlayers(c),
            call: (busName, action) => callPlayer(busName, action),
            icon: player => this._playerIcon(player),
        };

        const missing = missingMembers(this);
        if (missing.length)
            throw new Error(`GnomePlatform is missing ${missing.join(', ')}`);
    }

    destroy() {
        for (const id of this._timeouts)
            GLib.source_remove(id);
        this._timeouts.clear();
        if (this._installedId)
            this._appSys.disconnect(this._installedId);
        this._installedId = 0;
        this._virtualKeyboard = null;
        this._appEntries = null;
        this._catalogs.clear();
    }

    _later(ms, fn) {
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            this._timeouts.delete(id);
            fn();
            return GLib.SOURCE_REMOVE;
        });
        this._timeouts.add(id);
    }

    // --------------------------------------------------------------- general

    isCancelled(cancellable) {
        return Boolean(cancellable?.is_cancelled());
    }

    onCancelled(cancellable, fn) {
        cancellable?.connect(fn);
    }

    copy(text) {
        St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text);
        try {
            Main.osdWindowManager.showOne(
                global.display.get_current_monitor(),
                namedIcon('edit-copy-symbolic'),
                format(_('Copied: %s'), preview(text, 40)));
        } catch (e) {
            console.warn(`[Quick Run] OSD failed: ${e.message}`);
        }
    }

    /** Clipboard, then Ctrl+V (Ctrl+Shift+V in terminals) once the previous window has focus again. */
    paste(text) {
        St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text);
        this._later(180, () => this._pressPaste());
    }

    _pressPaste() {
        const win = global.display.get_focus_window();
        if (!win)
            return; // nowhere to paste; the text stays in the clipboard
        if (!this._virtualKeyboard) {
            // One virtual keyboard for the session: disposing it right after sending
            // keys crashes the shell. A fresh device drops its first events, so wait.
            this._virtualKeyboard = Clutter.get_default_backend().get_default_seat()
                .create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
            this._later(150, () => this._pressPaste());
            return;
        }
        const terminal = TERMINAL_CLASSES.test(`${win.get_wm_class() ?? ''} ${win.get_gtk_application_id?.() ?? ''}`);
        const keys = terminal
            ? [Clutter.KEY_Control_L, Clutter.KEY_Shift_L, Clutter.KEY_v]
            : [Clutter.KEY_Control_L, Clutter.KEY_v];
        let t = GLib.get_monotonic_time();
        for (const k of keys)
            this._virtualKeyboard.notify_keyval(t++, k, Clutter.KeyState.PRESSED);
        for (const k of [...keys].reverse())
            this._virtualKeyboard.notify_keyval(t++, k, Clutter.KeyState.RELEASED);
    }

    open(uri) {
        try {
            Gio.AppInfo.launch_default_for_uri(uri, global.create_app_launch_context(0, -1));
        } catch (e) {
            Main.notifyError('Quick Run', `${format(_('Could not open: %s'), uri)}\n${e.message}`);
        }
    }

    spawn(argv) {
        try {
            GLib.spawn_async(null, argv, null, GLib.SpawnFlags.SEARCH_PATH, null);
        } catch (e) {
            Main.notifyError('Quick Run', `${format(_('Could not start: %s'), argv.join(' '))}\n${e.message}`);
        }
    }

    hasProgram(name) {
        return Boolean(GLib.find_program_in_path(name));
    }

    hasUriHandler(scheme) {
        return Boolean(Gio.AppInfo.get_default_for_uri_scheme(scheme));
    }

    // ------------------------------------------------------------------ apps

    _entries() {
        if (this._appEntries)
            return this._appEntries;
        const str = (info, key) => {
            try {
                return info.get_string?.(key) ?? null;
            } catch {
                return null;
            }
        };
        this._appEntries = this._appSys.get_installed()
            .filter(info => info.should_show())
            .map(info => {
                const domain = GETTEXT_DOMAIN_KEYS.map(k => str(info, k)).find(Boolean);
                return {
                    id: info.get_id(),
                    terms: appTerms({
                        names: [info.get_name(), info.get_display_name()],
                        field: key => str(info, key),
                        catalogs: domain ? this._catalogsFor(domain) : [],
                        executable: info.get_executable?.() ?? null,
                    }),
                };
            });
        return this._appEntries;
    }

    /** German/English gettext catalogs of a translation domain (language packs). */
    _catalogsFor(domain) {
        if (!this._catalogs.has(domain)) {
            const found = [];
            for (const lang of CATALOG_LANGS) {
                for (const dir of LOCALE_DIRS) {
                    const path = `${dir}/${lang}/LC_MESSAGES/${domain}.mo`;
                    if (!GLib.file_test(path, GLib.FileTest.EXISTS))
                        continue;
                    try {
                        found.push(new MoFile(GLib.file_get_contents(path)[1]));
                        break;
                    } catch {
                        // unreadable catalog: try the next one
                    }
                }
            }
            this._catalogs.set(domain, found);
        }
        return this._catalogs.get(domain);
    }

    _appInfo(id) {
        const app = this._appSys.lookup_app(id);
        const info = app?.get_app_info();
        if (!app || (info && !info.should_show()))
            return null;
        return {
            name: app.get_name(),
            description: info?.get_description() ?? '',
            icon: app.get_icon(),
            activate: () => app.activate(),
        };
    }

    /** First installed app whose id contains text (snaps/flatpaks use prefixed ids). */
    _findApp(text) {
        if (!text)
            return null;
        const t = text.toLowerCase();
        return this._appSys.lookup_app(`${text}.desktop`) ??
            this._appSys.get_installed().map(i => i.get_id())
                .filter(id => id.toLowerCase().includes(t))
                .map(id => this._appSys.lookup_app(id)).find(Boolean) ?? null;
    }

    // ----------------------------------------------------------------- media

    _playerIcon(player) {
        if (player.artUrl?.startsWith('file://'))
            return Gio.FileIcon.new(Gio.File.new_for_uri(player.artUrl));
        return this._findApp(player.desktopEntry)?.get_icon() ?? 'multimedia-player-symbolic';
    }

    // ----------------------------------------------------------------- files

    async _queryIndex(text, kind, {excludeNoise}, cancellable) {
        if (!this._sparql)
            return null;
        const out = await run([this._sparql, 'query', '--dbus-service', 'org.freedesktop.LocalSearch3',
            buildSparql(text, kind, {excludeNoise})], cancellable);
        if (!out.includes('Results:'))
            return null; // LocalSearch not running → the core falls back to find
        return parseSparqlOutput(out).map(r => ({...r, path: uriToPath(r.uri)}));
    }

    async _find(text, kind, maxDepth, cancellable) {
        const words = text.split(/\s+/).filter(Boolean);
        const argv = ['timeout', '3', 'find', HOME, '-mindepth', '1', '-maxdepth', String(maxDepth),
            '(', '-name', '.*', '-o', '-name', 'snap', '-o', '-name', 'node_modules', ')', '-prune', '-o'];
        if (kind === 'folders')
            argv.push('-type', 'd');
        else if (kind === 'files')
            argv.push('-type', 'f');
        for (const w of words)
            argv.push('-iname', `*${w.replace(/[*?[\]\\]/g, '\\$&')}*`);
        argv.push('-printf', '%y\t%T@\t%p\0');   // NUL: names may contain tabs and newlines
        const out = await run(argv, cancellable);
        return out.split('\0').filter(Boolean).slice(0, 2000).map(line => {
            const first = line.indexOf('\t');
            const second = line.indexOf('\t', first + 1);
            const path = line.slice(second + 1);   // everything after the second tab
            return {path, isDir: line.slice(0, first) === 'd', mtime: parseFloat(line.slice(first + 1, second)) * 1000};
        });
    }

    async _listDir(dir, cancellable) {
        const en = await Gio.File.new_for_path(dir).enumerate_children_async(
            'standard::name,standard::type,standard::is-hidden',
            Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, cancellable);
        const entries = [];
        for (;;) {
            const infos = await en.next_files_async(200, GLib.PRIORITY_DEFAULT, cancellable);
            if (infos.length === 0 || entries.length > 5000)
                break;
            for (const i of infos) {
                entries.push({
                    name: i.get_name(),
                    isDir: i.get_file_type() === Gio.FileType.DIRECTORY,
                    hidden: i.get_is_hidden(),
                });
            }
        }
        return entries;
    }

    _fileIcon(path, isDir) {
        if (isDir) {
            const U = GLib.UserDirectory;
            const special = {
                [GLib.get_user_special_dir(U.DIRECTORY_DOCUMENTS)]: 'folder-documents',
                [GLib.get_user_special_dir(U.DIRECTORY_DOWNLOAD)]: 'folder-download',
                [GLib.get_user_special_dir(U.DIRECTORY_MUSIC)]: 'folder-music',
                [GLib.get_user_special_dir(U.DIRECTORY_PICTURES)]: 'folder-pictures',
                [GLib.get_user_special_dir(U.DIRECTORY_VIDEOS)]: 'folder-videos',
                [GLib.get_user_special_dir(U.DIRECTORY_DESKTOP)]: 'user-desktop',
                [HOME]: 'user-home',
            };
            return new Gio.ThemedIcon({names: [special[path] ?? 'folder', 'folder']});
        }
        const [type] = Gio.content_type_guess(path, null);
        return Gio.content_type_get_icon(type);
    }

    /** File manager with the item selected (org.freedesktop.FileManager1, also on KDE). */
    _showInFolder(uri) {
        Gio.DBus.session.call(
            'org.freedesktop.FileManager1', '/org/freedesktop/FileManager1',
            'org.freedesktop.FileManager1', 'ShowItems',
            new GLib.Variant('(ass)', [[uri], '']), null, Gio.DBusCallFlags.NONE, -1, null)
            .catch(() => this.open(Gio.File.new_for_uri(uri).get_parent()?.get_uri() ?? uri));
    }
}
