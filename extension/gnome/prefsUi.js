// SPDX-License-Identifier: GPL-2.0-or-later
//
// Preferences window content (libadwaita).
// Kept apart from prefs.js so tests can build it without GNOME Shell's resources.

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {N_, _} from '../core/i18n.js';
import {LANGUAGE_NAMES, applyLanguage, availableLanguages} from './language.js';

let DesktopAppInfo;
try {
    DesktopAppInfo = (await import('gi://GioUnix')).default.DesktopAppInfo;
} catch {
    DesktopAppInfo = Gio.DesktopAppInfo; // GLib < 2.86
}

/**
 * Creates a preferences row with markup off *before* the texts are set, so
 * "&" or "<Alt>" in titles show literally instead of breaking the label.
 */
function makeRow(Cls, props) {
    const r = new Cls({use_markup: false});
    Object.assign(r, props);
    return r;
}

const MODES = [
    ['both', N_('Both')],
    ['popup', N_('Popup only')],
    ['search', N_('GNOME search only')],
];

const ENGINES = [
    ['DuckDuckGo', 'https://duckduckgo.com/?q=%s'],
    ['Google', 'https://www.google.com/search?q=%s'],
    ['Startpage', 'https://www.startpage.com/do/search?q=%s'],
    ['Ecosia', 'https://www.ecosia.org/search?q=%s'],
    ['Bing', 'https://www.bing.com/search?q=%s'],
];

class PrefsBuilder {
    /**
     * @param {object} ext  the ExtensionPreferences, or a stand-in with path, metadata,
     *                      gettext and ngettext (tests)
     */
    constructor(ext) {
        this._ext = ext;
    }

    fill(window, settings) {
        applyLanguage(this._ext, settings.get_string('language'));
        window._settings = settings; // keep alive with the window
        window.set_default_size(640, 800);

        const page = new Adw.PreferencesPage({title: 'Quick Run', icon_name: 'system-search-symbolic'});
        window.add(page);

        page.add(this._displayGroup(settings));
        page.add(this._featureGroup(settings));
        page.add(this._fileGroup(settings));
        page.add(this._gnomeSearchGroup(settings));
        page.add(this._detailGroup(settings));
    }

    _combo(settings, key, options, title, subtitle = '') {
        const row = makeRow(Adw.ComboRow, {
            title, subtitle,
            model: Gtk.StringList.new(options.map(o => _(o[1]))),
        });
        const sync = () => {
            row.selected = Math.max(0, options.findIndex(o => o[0] === settings.get_string(key)));
        };
        sync();
        row.connect('notify::selected', () => settings.set_string(key, options[row.selected][0]));
        settings.connect(`changed::${key}`, sync);
        return row;
    }

    _displayGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: _('Display'),
            description: _('The popup is the PowerToys-Run-style window. In the GNOME search, ' +
                'results appear directly in the Super search.'),
        });

        const languages = [['', N_('System language')],
            ...availableLanguages(this._ext).map(code => [code, LANGUAGE_NAMES[code] ?? code])];
        group.add(this._combo(settings, 'language', languages, _('Language'),
            _('Of the results and hints; applies to this window when reopened. ' +
              'Searching always works in English and German.')));
        group.add(this._combo(settings, 'mode', MODES, _('Show Quick Run in')));

        const keyRow = makeRow(Adw.EntryRow, {
            title: _('Popup shortcut (e.g. <Alt>space, <Super>r)'),
            show_apply_button: true,
            text: settings.get_strv('popup-shortcut')[0] ?? '',
        });
        keyRow.connect('apply', () => {
            const accel = keyRow.text.trim();
            const [ok] = Gtk.accelerator_parse(accel);
            if (!ok || !accel) {
                keyRow.add_css_class('error');
                return;
            }
            keyRow.remove_css_class('error');
            settings.set_strv('popup-shortcut', [accel]);
        });
        group.add(keyRow);
        group.add(makeRow(Adw.ActionRow, {
            title: _('About Alt+Space'),
            subtitle: _('GNOME uses Alt+Space for the window menu. While the popup is active, ' +
                'that binding is removed temporarily and restored when Quick Run is disabled.'),
            css_classes: ['dim-label'],
        }));
        return group;
    }

    _featureGroup(settings) {
        const group = new Adw.PreferencesGroup({title: _('Features')});
        const sw = (key, title, subtitle = '') => {
            const row = makeRow(Adw.SwitchRow, {title, subtitle});
            settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
            group.add(row);
            return row;
        };
        sw('enable-calculator', _('Calculator & equations'),
            '2^10*3 · sqrt(2) · sin(30°) · 2x+3=11 · 255 in hex');
        sw('enable-units', _('Unit conversion'), '5 km in mi · 100 °F to °C · 3,5 GiB nach MB');
        sw('enable-base64', _('Base64'),
            _('“b64 text” encodes, “b64d …” decodes, Base64 strings are detected automatically'));
        sw('enable-emoji', _('Emoji'),
            _('“:fire” or “:feuer” finds 🔥, “:” alone shows recently used ones. Names in English and German'));
        const paste = sw('emoji-paste', _('Insert emoji directly'),
            _('Pastes into the window you were typing in instead of only copying ' +
              '(Ctrl+V, or Ctrl+Shift+V in terminals)'));
        settings.bind('enable-emoji', paste, 'sensitive', Gio.SettingsBindFlags.GET);
        sw('enable-media', _('Music control & Spotify'),
            _('“play”, “pause”, “next”/“weiter”, “musik” control running players; “sp …” searches Spotify'));
        sw('enable-apps', _('Apps'), _('Names and keywords in English and German'));
        const appsSearch = sw('apps-in-search', _('Separate app section in the GNOME search'),
            _('Only used when “Bilingual GNOME app search” is off'));
        settings.bind('enable-apps', appsSearch, 'sensitive', Gio.SettingsBindFlags.GET);
        sw('enable-system', _('System commands'),
            _('Lock, suspend, log out, restart, power off (e.g. “shutdown” or “ausschalten”)'));
        const sysSearch = sw('system-in-search', _('System commands in the GNOME search too'),
            _('GNOME only knows the words of the system language'));
        settings.bind('enable-system', sysSearch, 'sensitive', Gio.SettingsBindFlags.GET);
        sw('enable-shell', _('Shell commands'), _('With prefix, e.g. “> htop”'));
        sw('enable-web', _('Web search & URLs'),
            _('With prefix, e.g. “? gnome extensions”, or an address like github.com'));
        sw('web-fallback', _('Web search as the last popup suggestion'), _('For every input'));
        group.add(makeRow(Adw.ActionRow, {
            title: _('Literal search'),
            subtitle: _('Put text in "double quotes" to search for it literally: no calculator, ' +
                'conversion or detection, apps only by exact name, exact-phrase web search.'),
            css_classes: ['dim-label'],
        }));
        return group;
    }

    _fileGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: GLib.markup_escape_text(_('Files & folders'), -1),
            description: _('Uses the GNOME search index (LocalSearch), the same one Files uses. ' +
                '“file …”/“datei …” finds files, “folder …”/“ordner …” folders, ' +
                '“~/” or “/” browses a path (Tab completes, Ctrl+Enter shows the item in its folder).'),
        });
        const sw = (key, title, subtitle = '') => {
            const row = makeRow(Adw.SwitchRow, {title, subtitle});
            settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
            group.add(row);
            return row;
        };
        sw('enable-files', _('File and folder search'));
        const rows = [
            sw('files-auto', _('Without prefix in the popup'),
                _('Matching files and folders appear below apps for every input')),
            sw('files-in-search', _('Without prefix in the GNOME search'),
                _('Prefix and path search always work there')),
            sw('files-show-hidden', _('Include hidden and technical folders'),
                _('Dot folders, snap data, node_modules, caches')),
        ];
        rows.forEach(r => settings.bind('enable-files', r, 'sensitive', Gio.SettingsBindFlags.GET));
        return group;
    }

    _gnomeSearchGroup(settings) {
        const group = new Adw.PreferencesGroup({
            title: _('GNOME’s own search results'),
            description: _('Switch off what Quick Run already covers. GNOME’s search providers are ' +
                'system settings (the same as Settings → Search) and stay as set after Quick Run is ' +
                'disabled; results of other extensions are only hidden while Quick Run runs.'),
        });

        const merge = makeRow(Adw.SwitchRow, {
            title: _('Bilingual GNOME app search'),
            subtitle: _('GNOME’s app grid also finds apps by their English and German names ' +
                '(e.g. “einstellungen” and “settings”). GNOME’s own system actions are replaced ' +
                'by Quick Run’s bilingual ones.'),
        });
        settings.bind('hide-gnome-apps', merge, 'active', Gio.SettingsBindFlags.DEFAULT);
        group.add(merge);

        // search results added by other extensions (seen by Quick Run while running)
        let others = [];
        try {
            others = JSON.parse(settings.get_string('other-providers') || '[]');
        } catch {
            // broken setting: show no other providers
        }
        for (const other of others) {
            const extRow = makeRow(Adw.SwitchRow, {
                title: other.name,
                subtitle: other.active
                    ? _('Search results of this extension')
                    : _('Search results of this extension (extension currently not running)'),
            });
            const isShown = () => !settings.get_strv('hidden-providers').includes(other.key);
            extRow.active = isShown();
            extRow.connect('notify::active', () => {
                if (extRow.active === isShown())
                    return;
                const hidden = settings.get_strv('hidden-providers').filter(k => k !== other.key);
                if (!extRow.active)
                    hidden.push(other.key);
                settings.set_strv('hidden-providers', hidden);
            });
            group.add(extRow);
        }

        const sp = new Gio.Settings({schema_id: 'org.gnome.desktop.search-providers'});
        for (const prov of this._searchProviders()) {
            const row = makeRow(Adw.SwitchRow, {title: prov.name, subtitle: prov.note ? _(prov.note) : ''});
            if (prov.icon)
                row.add_prefix(new Gtk.Image({gicon: prov.icon, pixel_size: 32}));
            const isOn = () => (prov.defaultDisabled
                ? sp.get_strv('enabled').includes(prov.id)
                : !sp.get_strv('disabled').includes(prov.id));
            row.active = isOn();
            row.connect('notify::active', () => {
                if (row.active === isOn())
                    return;
                const key = prov.defaultDisabled ? 'enabled' : 'disabled';
                const list = sp.get_strv(key).filter(id => id !== prov.id);
                if (row.active === prov.defaultDisabled)
                    list.push(prov.id);
                sp.set_strv(key, list);
            });
            sp.connect('changed', () => {
                row.active = isOn();
            });
            group.add(row);
        }
        const ext = makeRow(Adw.SwitchRow, {
            title: _('External search providers'),
            subtitle: _('GNOME’s master switch for all providers above (not the app results)'),
        });
        sp.bind('disable-external', ext, 'active',
            Gio.SettingsBindFlags.DEFAULT | Gio.SettingsBindFlags.INVERT_BOOLEAN);
        group.add(ext);
        group._searchSettings = sp; // keep alive with the row
        return group;
    }

    /** Installed search providers (gnome-shell/search-providers/*.ini). */
    _searchProviders() {
        const NOTES = {
            'org.gnome.Calculator.desktop': N_('Quick Run calculates too'),
            'org.gnome.Nautilus.desktop': N_('Quick Run finds files and folders too'),
        };
        const dirs = [GLib.get_user_data_dir(), ...GLib.get_system_data_dirs()]
            .map(d => GLib.build_filenamev([d, 'gnome-shell', 'search-providers']));
        const seen = new Map();
        for (const dir of dirs) {
            let en;
            try {
                en = Gio.File.new_for_path(dir).enumerate_children('standard::name', 0, null);
            } catch {
                continue;
            }
            let info;
            while ((info = en.next_file(null))) {
                if (!info.get_name().endsWith('.ini'))
                    continue;
                const kf = new GLib.KeyFile();
                try {
                    kf.load_from_file(GLib.build_filenamev([dir, info.get_name()]), 0);
                    const id = kf.get_string('Shell Search Provider', 'DesktopId');
                    let defaultDisabled = false;
                    try {
                        defaultDisabled = kf.get_boolean('Shell Search Provider', 'DefaultDisabled');
                    } catch {
                        // key is optional
                    }
                    const app = DesktopAppInfo.new(id);
                    if (!app || seen.has(id))
                        continue;
                    seen.set(id, {id, defaultDisabled, name: app.get_name(), icon: app.get_icon(), note: NOTES[id]});
                } catch {
                    // unreadable provider file: skip it
                }
            }
        }
        return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
    }

    _detailGroup(settings) {
        const group = new Adw.PreferencesGroup({title: _('Details')});

        const engineRow = makeRow(Adw.ComboRow, {
            title: _('Search engine'),
            model: Gtk.StringList.new([...ENGINES.map(e => e[0]), _('Custom URL')]),
        });
        const urlRow = makeRow(Adw.EntryRow, {title: _('Search URL (%s = search term)'), show_apply_button: true});
        const syncEngine = () => {
            const url = settings.get_string('web-search-url');
            const idx = ENGINES.findIndex(e => e[1] === url);
            engineRow.selected = idx >= 0 ? idx : ENGINES.length;
            urlRow.text = url;
            urlRow.visible = idx < 0;
        };
        syncEngine();
        engineRow.connect('notify::selected', () => {
            if (engineRow.selected < ENGINES.length)
                settings.set_string('web-search-url', ENGINES[engineRow.selected][1]);
            else
                urlRow.visible = true;
        });
        urlRow.connect('apply', () => {
            if (urlRow.text.includes('%s'))
                settings.set_string('web-search-url', urlRow.text.trim());
        });
        settings.connect('changed::web-search-url', syncEngine);
        group.add(engineRow);
        group.add(urlRow);

        const entry = (key, title) => {
            const row = makeRow(Adw.EntryRow, {title, text: settings.get_string(key), show_apply_button: true});
            row.connect('apply', () => settings.set_string(key, row.text.trim()));
            group.add(row);
        };
        entry('shell-prefix', _('Prefix for shell commands'));
        entry('web-prefix', _('Prefix for web search'));
        entry('emoji-prefix', _('Prefix for emoji search'));
        entry('terminal', _('Terminal (empty = automatic, e.g. ptyxis, kgx, kitty)'));
        return group;
    }
}

/** Fills a preferences window for `ext` with the given settings. */
export function buildPreferences(window, settings, ext) {
    new PrefsBuilder(ext).fill(window, settings);
}
