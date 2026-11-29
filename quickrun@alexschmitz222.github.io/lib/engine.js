// SPDX-License-Identifier: GPL-2.0-or-later
//
// Turns a query string into a ranked list of results. Shared by the overview
// search provider and the popup.
//
// Result shape:
//   { id, title, subtitle, icon: string|Gio.Icon, score, activate(), copy? }

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {calculate, convertBase, looksLikeMath, CalcError} from './calc.js';
import {convertUnits} from './units.js';
import {base64Query} from './codec.js';
import {parseFileQuery, unquote} from './fileQuery.js';
import {FileSearch} from './files.js';
import {_, N_, format, uiLanguage} from './i18n.js';
import {EmojiStore} from './emojiCache.js';
import {MoFile} from './moLookup.js';
import {callPlayer, listPlayers, parseMediaCommand, parseSpotifyQuery, spotifySearchUri, spotifyWebUri} from './media.js';

const TERMINALS = [
    // [binary, args before the command]
    ['ptyxis', ['--new-window', '--']],
    ['kgx', ['--']],
    ['gnome-terminal', ['--']],
    ['konsole', ['-e']],
    ['alacritty', ['-e']],
    ['kitty', []],
    ['xterm', ['-e']],
];

function preview(text, max = 60) {
    const oneLine = text.replace(/\s*\n\s*/g, ' ⏎ ');
    return oneLine.length > max ? `${oneLine.slice(0, max)}…` : oneLine;
}

const TERMINAL_CLASSES = /ptyxis|terminal|kgx|console|kitty|alacritty|konsole|tilix|terminator|wezterm|foot|xterm|ghostty/i;

// One virtual keyboard for the session. Disposing it right after sending keys
// crashes the shell (the events are still queued), so it is created once and
// only released when the extension is disabled.
let virtualKeyboard = null;

export function releaseVirtualKeyboard() {
    virtualKeyboard = null;
}

/** Sends Ctrl+V (Ctrl+Shift+V in terminals) to the focused window. */
export function pasteClipboard() {
    const win = global.display.get_focus_window();
    if (!win)
        return; // nowhere to paste; the emoji stays in the clipboard
    const terminal = TERMINAL_CLASSES.test(`${win.get_wm_class() ?? ''} ${win.get_gtk_application_id?.() ?? ''}`);
    if (!virtualKeyboard) {
        // a fresh device drops its first events; give it a moment to register
        virtualKeyboard = Clutter.get_default_backend().get_default_seat()
            .create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 150, () => {
            pasteClipboard();
            return GLib.SOURCE_REMOVE;
        });
        return;
    }
    const keys = terminal
        ? [Clutter.KEY_Control_L, Clutter.KEY_Shift_L, Clutter.KEY_v]
        : [Clutter.KEY_Control_L, Clutter.KEY_v];
    let t = GLib.get_monotonic_time();
    for (const k of keys)
        virtualKeyboard.notify_keyval(t++, k, Clutter.KeyState.PRESSED);
    for (const k of [...keys].reverse())
        virtualKeyboard.notify_keyval(t++, k, Clutter.KeyState.RELEASED);
}

function logMediaError(e) {
    console.warn(`[Quick Run] media player: ${e.message}`);
}

export function copyToClipboard(text) {
    St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text);
    try {
        Main.osdWindowManager.showOne(
            global.display.get_current_monitor(),
            new Gio.ThemedIcon({name: 'edit-copy-symbolic'}),
            format(_('Copied: %s'), preview(text, 40)));
    } catch (e) {
        console.warn(`[Quick Run] OSD failed: ${e.message}`);
    }
}

function spawn(argv) {
    try {
        GLib.spawn_async(null, argv, null, GLib.SpawnFlags.SEARCH_PATH, null);
    } catch (e) {
        Main.notifyError('Quick Run', `${format(_('Could not start: %s'), argv.join(' '))}\n${e.message}`);
    }
}

function openUri(uri) {
    try {
        Gio.AppInfo.launch_default_for_uri(uri, global.create_app_launch_context(0, -1));
    } catch (e) {
        Main.notifyError('Quick Run', `${format(_('Could not open: %s'), uri)}\n${e.message}`);
    }
}

// Keywords are matched in every language, independent of the UI language.
const SYSTEM_COMMANDS = [
    {
        id: 'lock', title: N_('Lock screen'), icon: 'system-lock-screen-symbolic',
        keywords: ['lock', 'lock screen', 'sperren', 'bildschirm sperren', 'sperre'],
        run: () => Main.screenShield?.lock(true),
    },
    {
        id: 'suspend', title: N_('Suspend'), icon: 'media-playback-pause-symbolic',
        keywords: ['suspend', 'sleep', 'standby', 'bereitschaft', 'ruhezustand', 'schlafen', 'energie sparen'],
        run: () => spawn(['systemctl', 'suspend']),
    },
    {
        id: 'logout', title: N_('Log Out…'), icon: 'system-log-out-symbolic',
        keywords: ['log out', 'logout', 'sign out', 'abmelden', 'ausloggen'],
        run: () => spawn(['gnome-session-quit', '--logout']),
    },
    {
        id: 'reboot', title: N_('Restart…'), icon: 'system-reboot-symbolic',
        keywords: ['restart', 'reboot', 'neustart', 'neu starten', 'neustarten'],
        run: () => spawn(['gnome-session-quit', '--reboot']),
    },
    {
        id: 'poweroff', title: N_('Power Off…'), icon: 'system-shutdown-symbolic',
        keywords: ['shutdown', 'shut down', 'power off', 'poweroff', 'turn off', 'halt',
            'ausschalten', 'herunterfahren', 'runterfahren', 'abschalten'],
        run: () => spawn(['gnome-session-quit', '--power-off']),
    },
];

const HELP_WORDS = ['help', 'hilfe', '??'];

// app names are searchable in these languages, whatever the UI language
const SEARCH_LOCALES = ['de', 'de_DE', 'en', 'en_US', 'en_GB'];

/** `"text"` → literal search; a missing closing quote is fine while typing. */
function parseLiteral(q) {
    const m = /^"(.*?)"?$/s.exec(q);
    return m && q.length > 1 ? m[1] : null;
}

export class Engine {
    /**
     * @param {Gio.Settings} settings
     */
    constructor(settings, extensionPath) {
        this._settings = settings;
        this._files = new FileSearch(settings);
        this._emoji = new EmojiStore(extensionPath);
    }

    _enabled(key) {
        return this._settings.get_boolean(key);
    }

    /**
     * @param {string} query
     * @param {'search'|'popup'} context
     * @returns {object[]}
     */
    query(query, context) {
        const q = query.trim();
        if (!q)
            return [];

        const results = [];
        const shellPrefix = this._settings.get_string('shell-prefix');
        const webPrefix = this._settings.get_string('web-prefix');
        const inSearch = context === 'search';
        // With "bilingual GNOME app search" on, apps go into GNOME's own app grid
        // (see appIds()), so they are not listed again here.
        const replacing = this._enabled('hide-gnome-apps');
        const wantApps = this._enabled('enable-apps') &&
            (!inSearch || (!replacing && this._enabled('apps-in-search')));
        const wantSystem = this._enabled('enable-system') &&
            (!inSearch || replacing || this._enabled('system-in-search'));

        // "help", "hilfe" or "??" → cheat sheet of everything Quick Run understands
        if (HELP_WORDS.includes(q.toLowerCase()))
            return this._helpResults();

        // Prefixed modes are exclusive. File/folder modes ("~/…", "/…",
        // "file …", "ordner …") deliver their results via queryAsync().
        if (this._enabled('enable-files') && parseFileQuery(q))
            return results;
        // "sp <text>" / "spotify <text>" → search in Spotify (exclusive)
        const spotify = this._enabled('enable-media') ? parseSpotifyQuery(q) : null;
        if (spotify)
            return [this._spotifyResult(spotify)];

        // ":name" → emoji (exclusive). Comes from queryAsync until the index is loaded.
        const emojiQuery = this._emojiQuery(q);
        if (emojiQuery !== null) {
            const index = this._emoji.index;
            return index ? this._emojiResults(index, emojiQuery, context) : results;
        }
        if (shellPrefix && q.startsWith(shellPrefix) && this._enabled('enable-shell')) {
            const cmd = q.slice(shellPrefix.length).trim();
            if (cmd)
                results.push(...this._shellResults(cmd));
            return results;
        }
        if (webPrefix && q.startsWith(webPrefix) && this._enabled('enable-web')) {
            const text = q.slice(webPrefix.length).trim();
            if (text)
                results.push(this._webResult(text, 100));
            return results;
        }

        // "quoted" → take the text literally: no calculator, units, URL or
        // Base64 detection, apps only by exact substring, exact-phrase web search.
        const literal = parseLiteral(q);
        if (literal !== null) {
            if (!literal.trim())
                return results;
            if (wantApps)
                results.push(...this._literalAppResults(literal));
            if (this._enabled('enable-web'))
                results.push(this._webResult(`"${literal}"`, 50));
            results.sort((a, b) => b.score - a.score);
            return results;
        }

        if (this._enabled('enable-base64'))
            results.push(...this._base64Results(q));
        if (this._enabled('enable-calculator'))
            results.push(...this._calcResults(q, context));
        if (this._enabled('enable-units'))
            results.push(...this._unitResults(q));
        if (this._enabled('enable-web'))
            results.push(...this._urlResults(q));
        if (wantSystem)
            results.push(...this._systemResults(q));
        if (wantApps)
            results.push(...this._appResults(q));
        if (!inSearch && this._enabled('enable-web') && this._settings.get_boolean('web-fallback'))
            results.push(this._webResult(q, 1));

        results.sort((a, b) => b.score - a.score);
        return results;
    }

    /**
     * Slower results (files and folders), merged in by the caller once ready.
     * @param {string} query
     * @param {'search'|'popup'} context
     * @param {Gio.Cancellable} cancellable
     * @param {object[]} syncResults - what query() returned for the same input
     */
    async queryAsync(query, context, cancellable, syncResults = []) {
        const q = query.trim();
        if (HELP_WORDS.includes(q.toLowerCase()))
            return [];
        const emojiQuery = this._emojiQuery(q);
        if (emojiQuery !== null) {
            if (this._emoji.index)
                return []; // already delivered synchronously
            const index = await this._emoji.ready().catch(e => {
                console.warn(`[Quick Run] emoji: ${e.message}`);
                return null;
            });
            return index ? this._emojiResults(index, emojiQuery, context) : [];
        }
        const media = this._enabled('enable-media') && parseMediaCommand(q)
            ? this._mediaResults(parseMediaCommand(q), cancellable).catch(e => {
                if (!cancellable?.is_cancelled())
                    console.warn(`[Quick Run] media: ${e.message}`);
                return [];
            })
            : Promise.resolve([]);
        const files = await this._fileResults(q, context, cancellable, syncResults);
        return [...await media, ...files];
    }

    async _fileResults(q, context, cancellable, syncResults) {
        if (!q || !this._enabled('enable-files'))
            return [];
        const fq = parseFileQuery(q);
        if (fq?.mode === 'path')
            return this._files.listPath(fq.path, cancellable);
        if (fq)
            return this._files.search(fq.text, fq.kind, 60, cancellable);

        const auto = context === 'popup' ? this._enabled('files-auto') : this._enabled('files-in-search');
        if (!auto)
            return [];
        if (q.startsWith('"'))
            return this._files.search(unquote(q), 'any', 45, cancellable);
        // don't bury a calculator/unit/Base64 answer under file names
        const answered = syncResults.some(r => /^(calc|unit|b64)/.test(r.id));
        if (answered || q.length < 3 || this._prefixed(q))
            return [];
        return this._files.search(q, 'any', 30, cancellable);
    }

    // ------------------------------------------------------------------ help

    _helpResults() {
        const sp = this._settings.get_string('shell-prefix');
        const wp = this._settings.get_string('web-prefix');
        const ep = this._settings.get_string('emoji-prefix');
        const entries = [
            ['enable-calculator', N_('Calculate'), '2^10*3 · sqrt(2) · sin(30°) · 15% * 80 · 255 in hex',
                'accessories-calculator-symbolic', '2^10*3'],
            ['enable-calculator', N_('Solve equations'), '2x+3=11 · x^2=9 · 2^x=1024',
                'accessories-calculator-symbolic', '2x+3=11'],
            ['enable-units', N_('Convert units'), '5 km in mi · 100 °F to °C · 3,5 GiB nach MB',
                'view-refresh-symbolic', '5 km in mi'],
            ['enable-emoji', N_('Emoji'), `${ep}fire · ${ep}daumen hoch · ${ep} (${_('recently used')})`,
                'face-smile-symbolic', ep],
            ['enable-base64', N_('Base64'), 'b64 Hallo · b64d SGFsbG8= · base64 decode …',
                'insert-text-symbolic', 'b64 '],
            ['enable-media', N_('Control music'), 'play · pause · next · weiter · zurück · musik',
                'multimedia-player-symbolic', ''],
            ['enable-media', N_('Search Spotify'), 'sp daft punk · spotify lofi', 'audio-x-generic-symbolic', 'sp '],
            ['enable-apps', N_('Start apps'), 'firefox · einstellungen · settings', 'view-app-grid-symbolic', ''],
            ['enable-system', N_('System commands'), 'shutdown · ausschalten · neustart · lock · sperren',
                'system-shutdown-symbolic', ''],
            ['enable-files', N_('Find files'), 'datei rechnung · file invoice · suche …',
                'text-x-generic-symbolic', 'datei '],
            ['enable-files', N_('Find folders'), 'ordner projekte · folder projects', 'folder-symbolic', 'ordner '],
            ['enable-files', N_('Browse a path'), _('~/Doc → Tab completes · /usr/share'),
                'folder-open-symbolic', '~/'],
            ['enable-shell', N_('Run a shell command'), `${sp} htop · ${sp} sudo apt update`,
                'utilities-terminal-symbolic', `${sp} `],
            ['enable-web', N_('Search the web'), `${wp} gnome extensions · github.com`,
                'web-browser-symbolic', `${wp} `],
            [null, N_('Search literally'), _('"2+2" → no calculation, exact names, exact-phrase web search'),
                'edit-find-symbolic', '"'],
        ];
        return entries
            .filter(([key]) => !key || this._enabled(key))
            .map(([, title, examples, icon, fill], i) => ({
                id: `help:${i}`,
                title: _(title),
                subtitle: examples,
                icon,
                score: 100 - i,
                fill, // Enter puts this into the search field instead of running something
                activate: () => {},
            }));
    }

    // ----------------------------------------------------------------- media

    _playerIcon(player) {
        const appSys = Shell.AppSystem.get_default();
        const entry = player.desktopEntry;
        let app = entry ? appSys.lookup_app(`${entry}.desktop`) : null;
        // snaps/flatpaks use prefixed desktop ids, e.g. spotify_spotify.desktop
        app ??= entry ? appSys.get_installed().map(i => i.get_id())
            .filter(id => id.toLowerCase().includes(entry.toLowerCase()))
            .map(id => appSys.lookup_app(id)).find(Boolean) : null;
        if (player.artUrl.startsWith('file://'))
            return Gio.FileIcon.new(Gio.File.new_for_uri(player.artUrl));
        return app?.get_icon() ?? 'multimedia-player-symbolic';
    }

    async _mediaResults(action, cancellable) {
        const players = await listPlayers(cancellable);
        if (players.length === 0)
            return [];
        const LABELS = {
            PlayPause: [N_('Play/Pause'), 'media-playback-start-symbolic'],
            Play: [N_('Play'), 'media-playback-start-symbolic'],
            Pause: [N_('Pause'), 'media-playback-pause-symbolic'],
            Stop: [N_('Stop'), 'media-playback-stop-symbolic'],
            Next: [N_('Next track'), 'media-skip-forward-symbolic'],
            Previous: [N_('Previous track'), 'media-skip-backward-symbolic'],
        };
        const STATUS = {Playing: N_('Playing'), Paused: N_('Paused'), Stopped: N_('Stopped')};
        const track = p => [p.title, p.artist].filter(Boolean).join(' – ') || _('Nothing playing');
        const results = [];
        players.slice(0, 3).forEach((p, i) => {
            const where = `${_(STATUS[p.status] ?? p.status)}  ·  ${p.identity}`;
            if (action === 'Status') {
                // now playing + the common controls for the first player
                results.push({
                    id: `media:${p.busName}:status`,
                    title: `${p.status === 'Playing' ? '▶' : '⏸'}  ${track(p)}`,
                    subtitle: `${where}  ·  ${_('Enter: play/pause')}`,
                    icon: this._playerIcon(p), score: 93 - i,
                    activate: () => callPlayer(p.busName, 'PlayPause').catch(logMediaError),
                });
                if (i === 0) {
                    for (const a of ['Next', 'Previous']) {
                        results.push({
                            id: `media:${p.busName}:${a}`, title: _(LABELS[a][0]), subtitle: where,
                            icon: LABELS[a][1], score: 92.5 - results.length * 0.01,
                            activate: () => callPlayer(p.busName, a).catch(logMediaError),
                        });
                    }
                }
                return;
            }
            const [label, icon] = LABELS[action];
            results.push({
                id: `media:${p.busName}:${action}`,
                title: `${_(label)}  ·  ${p.identity}`,
                subtitle: `${track(p)}  ·  ${_(STATUS[p.status] ?? p.status)}`,
                icon: i === 0 ? icon : this._playerIcon(p), score: 93 - i,
                activate: () => callPlayer(p.busName, action).catch(logMediaError),
            });
        });
        return results;
    }

    _spotifyResult(text) {
        const appSys = Shell.AppSystem.get_default();
        const app = appSys.get_installed().map(i => i.get_id())
            .filter(id => /spotify/i.test(id)).map(id => appSys.lookup_app(id)).find(Boolean);
        const hasHandler = Boolean(Gio.AppInfo.get_default_for_uri_scheme('spotify'));
        const uri = hasHandler ? spotifySearchUri(text) : spotifyWebUri(text);
        return {
            id: `spotify:${text}`,
            title: format(_('Search Spotify for “%s”'), text),
            subtitle: hasHandler ? _('Opens the Spotify app') : _('Spotify app not found – opens the web player'),
            icon: app?.get_icon() ?? 'audio-x-generic-symbolic',
            score: 100,
            activate: () => openUri(uri),
        };
    }

    // ----------------------------------------------------------------- emoji

    /** ":fire", ":thumbs_up:", ":" alone (recent) → the name part, else null. */
    _emojiQuery(q) {
        const prefix = this._settings.get_string('emoji-prefix');
        if (!this._enabled('enable-emoji') || !prefix || !q.startsWith(prefix))
            return null;
        const name = q.slice(prefix.length).replace(/:$/, '').trim();
        // "::" or ":)" etc. are not emoji searches
        if (name && !/^[\p{L}\p{N}]/u.test(name))
            return null;
        return name;
    }

    _emojiResults(index, name, context) {
        const lang = uiLanguage() === 'de' ? 'de' : 'en';
        const other = lang === 'de' ? 'en' : 'de';
        const limit = context === 'popup' ? 9 : 6;
        let hits;
        if (!name) {
            hits = this._settings.get_strv('emoji-recent')
                .map(e => index.lookup(e)).filter(Boolean).slice(0, limit)
                .map((e, i) => ({emoji: e.emoji, names: e.names, rank: 100 - i}));
        } else {
            hits = index.search(name, {limit});
        }
        const paste = this._enabled('emoji-paste');
        const hint = paste ? _('Enter to insert') : _('Enter to copy');
        return hits.map((h, i) => {
            const title = h.names[lang] ?? h.names[other] ?? h.emoji;
            const alt = h.names[other] && h.names[other] !== title ? `${h.names[other]}  ·  ` : '';
            return {
                id: `emoji:${h.emoji}`,
                title: `${title.charAt(0).toUpperCase()}${title.slice(1)}`,
                subtitle: `${name ? '' : `${_('Recently used')}  ·  `}${alt}${hint}`,
                icon: 'face-smile-symbolic',
                emoji: h.emoji,
                section: 'emoji',
                score: 100 - i * 0.1,
                copy: h.emoji,
                keepOverview: !paste, // pasting needs the target window focused
                activate: () => this._useEmoji(h.emoji, paste),
            };
        });
    }

    _useEmoji(emoji, paste) {
        const recent = [emoji, ...this._settings.get_strv('emoji-recent').filter(e => e !== emoji)];
        this._settings.set_strv('emoji-recent', recent.slice(0, 24));
        if (!paste) {
            copyToClipboard(emoji);
            return;
        }
        St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, emoji);
        // give the previously focused window its focus back, then press Ctrl+V
        // (Ctrl+Shift+V in terminals)
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 180, () => {
            pasteClipboard();
            return GLib.SOURCE_REMOVE;
        });
    }

    /** Desktop ids of apps matching q in English or German, best first. */
    appIds(query) {
        const q = query.trim();
        if (!q || !this._enabled('enable-apps'))
            return [];
        return this._appResults(q).map(r => r.id.replace(/^app:/, ''));
    }

    /**
     * All results for the GNOME search (sync + async), shared by the search
     * sections so each keystroke searches once.
     */
    searchAll(query, cancellable) {
        if (this._lastSearch?.query === query)
            return this._lastSearch.promise;
        const promise = (async () => {
            const results = this.query(query, 'search');
            let extra = [];
            try {
                extra = await this.queryAsync(query, 'search', cancellable, results);
            } catch (e) {
                if (!cancellable?.is_cancelled())
                    console.warn(`[Quick Run] async search: ${e.message}`);
            }
            return [...results, ...extra].sort((x, y) => y.score - x.score);
        })();
        this._lastSearch = {query, promise};
        // a cancelled run must not be reused by the next keystroke
        cancellable?.connect(() => {
            if (this._lastSearch?.promise === promise)
                this._lastSearch = null;
        });
        return promise;
    }

    _prefixed(q) {
        return [this._settings.get_string('shell-prefix'), this._settings.get_string('web-prefix')]
            .some(p => p && q.startsWith(p));
    }

    // ------------------------------------------------------------ calculator

    _calcResults(q, context) {
        const hint = _('Enter to copy');
        try {
            const base = convertBase(q);
            if (base !== null) {
                return [{
                    id: `calc:${q}`, title: base, subtitle: `${q}  ·  ${hint}`,
                    icon: 'accessories-calculator-symbolic', score: 95, copy: base,
                    activate: () => copyToClipboard(base),
                }];
            }
            const r = calculate(q.replace(/^=/, ''));
            if (!r)
                return [];
            const copy = r.kind === 'equation' && r.values.length === 1
                ? r.text.split('= ')[1] : r.text;
            return [{
                id: `calc:${q}`,
                title: r.kind === 'equation' ? r.text : `= ${r.text}`,
                subtitle: `${r.kind === 'equation' ? _('Equation') : q}  ·  ${hint}`,
                icon: 'accessories-calculator-symbolic', score: 95, copy,
                activate: () => copyToClipboard(copy),
            }];
        } catch (e) {
            if (!(e instanceof CalcError) && !(e instanceof TypeError))
                console.warn(`[Quick Run] calc: ${e.message}`);
            if (context === 'popup' && looksLikeMath(q)) {
                return [{
                    id: `calc-err:${q}`, title: _('Invalid expression'), subtitle: e.message,
                    icon: 'dialog-warning-symbolic', score: 90, activate: () => {},
                }];
            }
            return [];
        }
    }

    _unitResults(q) {
        const r = convertUnits(q);
        if (!r)
            return [];
        return [{
            id: `unit:${q}`, title: r.text, subtitle: `${r.detail}  ·  ${_('Enter to copy')}`,
            icon: 'view-refresh-symbolic', score: 96, copy: r.copy,
            activate: () => copyToClipboard(r.copy),
        }];
    }

    // ---------------------------------------------------------------- base64

    _base64Results(q) {
        const r = base64Query(q);
        if (!r)
            return [];
        const hint = _('Enter to copy');
        const out = [];
        if (r.encoded !== undefined) {
            out.push({
                id: `b64e:${q}`, title: r.encoded,
                subtitle: `${format(_('Base64 of “%s”'), preview(r.input, 40))}  ·  ${hint}`,
                icon: 'insert-text-symbolic', score: 97, copy: r.encoded,
                activate: () => copyToClipboard(r.encoded),
            });
        }
        if (r.decoded) {
            out.push({
                id: `b64d:${q}`, title: preview(r.decoded, 120),
                subtitle: `${_('Decoded from Base64')}  ·  ${hint}`,
                icon: 'insert-text-symbolic', score: r.explicit ? 98 : 75, copy: r.decoded,
                activate: () => copyToClipboard(r.decoded),
            });
        } else if (r.explicit && r.encoded === undefined) {
            out.push({
                id: `b64err:${q}`, title: _('Not valid Base64'),
                subtitle: _('Or the decoded data is not readable text'),
                icon: 'dialog-warning-symbolic', score: 90, activate: () => {},
            });
        }
        return out;
    }

    // ----------------------------------------------------------------- shell

    _terminalArgv(cmd) {
        let term = this._settings.get_string('terminal').trim();
        let pre = null;
        if (term) {
            const known = TERMINALS.find(([bin]) => bin === term);
            pre = known ? known[1] : ['-e'];
        } else {
            const found = TERMINALS.find(([bin]) => GLib.find_program_in_path(bin));
            if (!found)
                return null;
            [term, pre] = found;
        }
        const prompt = _('[Press any key to close]').replace(/"/g, '\\"');
        const keep = `echo; read -n 1 -s -r -p "${prompt}"`;
        return [term, ...pre, 'bash', '-c', `${cmd}; ${keep}`];
    }

    _shellResults(cmd) {
        const results = [];
        const termArgv = this._terminalArgv(cmd);
        if (termArgv) {
            results.push({
                id: `shell-term:${cmd}`, title: cmd,
                subtitle: format(_('Run in terminal (%s)'), termArgv[0]),
                icon: 'utilities-terminal-symbolic', score: 100,
                activate: () => spawn(termArgv),
            });
        }
        results.push({
            id: `shell-bg:${cmd}`, title: cmd, subtitle: _('Run in background (no window)'),
            icon: 'system-run-symbolic', score: 99,
            activate: () => spawn(['bash', '-c', cmd]),
        });
        return results;
    }

    // ------------------------------------------------------------------- web

    _webResult(text, score) {
        const tpl = this._settings.get_string('web-search-url');
        const url = tpl.replace('%s', encodeURIComponent(text));
        let host = '';
        try {
            host = GLib.Uri.parse(url, GLib.UriFlags.NONE).get_host().replace(/^www\./, '');
        } catch {}
        return {
            id: `web:${text}`, title: format(_('Search the web for “%s”'), text.replace(/^"|"$/g, '')),
            subtitle: text.startsWith('"') ? `${host}  ·  ${_('exact phrase')}` : host,
            icon: 'web-browser-symbolic', score,
            activate: () => openUri(url),
        };
    }

    _urlResults(q) {
        if (/\s/.test(q))
            return [];
        const isUrl = /^https?:\/\/\S+$/i.test(q) ||
            /^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(\/\S*)?$/i.test(q);
        if (!isUrl || /^\d+(\.\d+)*$/.test(q))
            return [];
        const url = /^https?:/i.test(q) ? q : `https://${q}`;
        return [{
            id: `url:${url}`, title: url, subtitle: _('Open in browser'),
            icon: 'web-browser-symbolic', score: 80,
            activate: () => openUri(url),
        }];
    }

    // ---------------------------------------------------------------- system

    _systemResults(q) {
        const lq = q.toLowerCase();
        if (lq.length < 3)
            return [];
        return SYSTEM_COMMANDS
            .filter(c => c.keywords.some(k => k.startsWith(lq)) ||
                _(c.title).toLowerCase().startsWith(lq) || c.title.toLowerCase().startsWith(lq))
            .map(c => ({
                id: `sys:${c.id}`, title: _(c.title), subtitle: _('System command'),
                icon: c.icon, score: 70, activate: c.run,
            }));
    }

    // ------------------------------------------------------------------ apps

    _appResult(app, rank) {
        const info = app.get_app_info();
        return {
            id: `app:${app.get_id()}`,
            title: app.get_name(),
            subtitle: info?.get_description() ?? _('Application'),
            icon: app.get_icon() ?? 'application-x-executable-symbolic',
            score: 85 - Math.min(rank, 30),
            section: 'apps',
            activate: () => app.activate(),
        };
    }

    /**
     * Search terms of every app in German and English (plus the shell's own
     * language), independent of the UI language: "Einstellungen" and "Settings"
     * both find GNOME Settings.
     */
    _appIndex() {
        if (this._index)
            return this._index;
        const appSys = Shell.AppSystem.get_default();
        this._installedId ??= appSys.connect('installed-changed', () => {
            this._index = null;
        });
        const KEYS = ['Name', 'GenericName', 'X-GNOME-FullName', 'Keywords'];
        const fields = [];
        for (const key of KEYS) {
            fields.push(key);
            for (const lang of SEARCH_LOCALES)
                fields.push(`${key}[${lang}]`);
        }
        const str = (info, key) => {
            try {
                return info.get_string?.(key) ?? null;
            } catch {
                return null;
            }
        };
        const add = (words, v) => v?.split(';').forEach(w => w.trim() && words.add(w.trim()));
        this._index = appSys.get_installed()
            .filter(info => info.should_show())
            .map(info => {
                const words = new Set([info.get_name(), info.get_display_name()]);
                // translations inside the .desktop file (Flatpak, Snap, most upstream apps)
                for (const f of fields)
                    add(words, str(info, f));
                // translations from language packs (Ubuntu strips them from .desktop files)
                const domain = str(info, 'X-Ubuntu-Gettext-Domain') ?? str(info, 'X-GNOME-Gettext-Domain');
                for (const catalog of domain ? this._appCatalogs(domain) : []) {
                    for (const key of KEYS)
                        add(words, catalog.lookup(str(info, key)));
                }
                const exe = info.get_executable?.();
                if (exe)
                    words.add(GLib.path_get_basename(exe));
                return {id: info.get_id(), terms: [...words].filter(Boolean).map(w => w.toLowerCase())};
            });
        return this._index;
    }

    /** German (and English) gettext catalogs of an app's translation domain. */
    _appCatalogs(domain) {
        this._catalogs ??= new Map();
        if (!this._catalogs.has(domain)) {
            const found = [];
            for (const lang of ['de', 'en_GB', 'en']) {
                for (const dir of ['/usr/share/locale-langpack', '/usr/share/locale']) {
                    const path = `${dir}/${lang}/LC_MESSAGES/${domain}.mo`;
                    if (!GLib.file_test(path, GLib.FileTest.EXISTS))
                        continue;
                    try {
                        found.push(new MoFile(GLib.file_get_contents(path)[1]));
                        break;
                    } catch {}
                }
            }
            this._catalogs.set(domain, found);
        }
        return this._catalogs.get(domain);
    }

    /** Builds the app index ahead of the first query (called when idle). */
    warmUp() {
        try {
            this._appIndex();
        } catch (e) {
            console.warn(`[Quick Run] app index: ${e.message}`);
        }
    }

    _appResults(q) {
        const appSys = Shell.AppSystem.get_default();
        const lq = q.toLowerCase();
        const ids = [];

        // 1) GNOME's own ranking (shell language, fuzzy-ish)
        try {
            for (const group of Shell.AppSystem.search(lq))
                ids.push(...group);
        } catch (e) {
            console.warn(`[Quick Run] app search: ${e.message}`);
        }

        // 2) bilingual names/keywords: word prefix first, then substring
        const words = lq.split(/\s+/);
        const scored = [];
        for (const entry of this._appIndex()) {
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
        // prefix hits rank with GNOME's results, plain substring hits after them
        const strong = scored.filter(([sc]) => sc >= 2).map(([, id]) => id);
        const weak = scored.filter(([sc]) => sc < 2).map(([, id]) => id);
        const merged = [...new Set([...ids.slice(0, 3), ...strong, ...ids, ...weak])];

        const out = [];
        for (const id of merged) {
            const app = appSys.lookup_app(id);
            if (!app || (app.get_app_info() && !app.get_app_info().should_show()))
                continue;
            out.push(this._appResult(app, out.length));
            if (out.length >= 8)
                break;
        }
        return out;
    }

    destroy() {
        this._emoji = null;
        this._catalogs = null;
        releaseVirtualKeyboard();
        if (this._installedId) {
            Shell.AppSystem.get_default().disconnect(this._installedId);
            this._installedId = 0;
        }
        this._index = null;
    }

    /** Exact, case-insensitive substring of a name or keyword (de/en), no fuzzy matching. */
    _literalAppResults(text) {
        const needle = text.toLowerCase();
        const appSys = Shell.AppSystem.get_default();
        return this._appIndex()
            .map(e => [Math.min(...e.terms.map(t => t.indexOf(needle)).filter(i => i >= 0)), e.id])
            .filter(([pos]) => Number.isFinite(pos))
            .sort((x, y) => x[0] - y[0])
            .map(([, id]) => appSys.lookup_app(id))
            .filter(Boolean)
            .slice(0, 8)
            .map((app, i) => this._appResult(app, i));
    }
}
