// SPDX-License-Identifier: GPL-2.0-or-later
//
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {Engine} from './core/engine.js';
import {setTranslator} from './core/i18n.js';
import {applyLanguage} from './gnome/language.js';
import {GnomePlatform} from './gnome/platform.js';
import {QuickRunPopup} from './gnome/popup.js';
import {QuickRunSearchProvider, SECTIONS} from './gnome/searchProvider.js';
import {ActionsService} from './gnome/actions.js';
import {setIconsDir} from './gnome/icons.js';
import {PROVIDER, popupText, quickRunActions} from './core/actions.js';

const WM_SCHEMA = 'org.gnome.desktop.wm.keybindings';
const WM_KEY = 'activate-window-menu';

export default class QuickRunExtension extends Extension {
    enable() {
        setIconsDir(this.dir.get_child('icons'), 'quick-run');
        this._settings = this.getSettings();
        applyLanguage(this, this._settings.get_string('language'));
        // desktop-neutral core (core/) + GNOME adapter (gnome/), see core/platform.js
        this._platform = new GnomePlatform(this._settings, this.path);
        this._engine = new Engine(this._platform);
        this._popup = null;
        this._providers = null;
        this._keybound = false;

        this._settingsIds = [
            this._settings.connect('changed::mode', () => this._apply()),
            this._settings.connect('changed::hide-gnome-apps', () => this._apply()),
            this._settings.connect('changed::hidden-providers', () => this._applyHiddenProviders()),
            this._settings.connect('changed::language', () => {
                applyLanguage(this, this._settings.get_string('language'));
                // GNOME reads the section headers once, when it builds the providers
                if (this._providers) {
                    this._removeProvider();
                    this._addProvider();
                }
            }),
            this._settings.connect('changed::popup-shortcut', () => {
                this._unbindKey();
                this._apply();
            }),
        ];
        this._restoreWmBindings(); // in case the shell crashed last time
        this._apply();
        this._startActions();
        this._watchOtherProviders();
        // build the bilingual app index before the first search
        this._warmUpId = GLib.idle_add(GLib.PRIORITY_LOW, () => {
            this._warmUpId = 0;
            this._engine?.warmUp();
            return GLib.SOURCE_REMOVE;
        });
    }

    disable() {
        this._actions?.destroy();
        this._actions = null;
        if (this._warmUpId) {
            GLib.source_remove(this._warmUpId);
            this._warmUpId = 0;
        }
        this._settingsIds?.forEach(id => this._settings.disconnect(id));
        this._settingsIds = null;
        this._restoreGnomeApps();
        this._unwatchOtherProviders();
        this._removeProvider();
        this._unbindKey();
        this._popup?.destroy();
        this._popup = null;
        if (this._overviewHiddenId) {
            Main.overview.disconnect(this._overviewHiddenId);
            this._overviewHiddenId = 0;
        }
        this._engine?.destroy();
        this._engine = null;
        this._platform?.destroy();
        this._platform = null;
        this._settings = null;
        setTranslator();
        setIconsDir(null);
    }

    _apply() {
        const mode = this._settings.get_string('mode');
        const wantSearch = mode === 'search' || mode === 'both';
        const wantPopup = mode === 'popup' || mode === 'both';

        if (wantSearch)
            this._addProvider();
        else
            this._removeProvider();

        // Only touch GNOME's app results while Quick Run is in the search.
        if (wantSearch && this._settings.get_boolean('hide-gnome-apps'))
            this._mergeGnomeApps();
        else
            this._restoreGnomeApps();

        // The popup also backs the "click on the Quick Run header" action, so it
        // is created whenever anything is enabled; only the shortcut depends on mode.
        this._popup ??= new QuickRunPopup(this._engine, this._platform, () => this.openPreferences());
        if (wantPopup)
            this._bindKey();
        else
            this._unbindKey();
    }

    // ------------------------------------------------------- search provider

    _addProvider() {
        if (this._providers)
            return;
        const controller = Main.overview.searchController;
        const view = controller._searchResults;
        this._providers = SECTIONS.map(section => {
            const provider = new QuickRunSearchProvider(this, this._engine, section,
                text => this._openPopupFromOverview(text));
            controller.addProvider(provider);
            return provider;
        });

        // Order: Quick Run answers first (so Enter picks a calculation), emoji next,
        // GNOME's apps, then our apps (if separate) and files.
        try {
            const list = view._providers;
            const content = this._providers[0].display.get_parent();
            const [main, emoji, apps, files] = this._providers;
            const place = (provider, index) => {
                list.splice(list.indexOf(provider), 1);
                list.splice(index, 0, provider);
                content.set_child_at_index(provider.display, index);
            };
            place(main, 0);
            place(emoji, 1);
            const gnomeApps = list.findIndex(p => p.id === 'applications');
            place(apps, gnomeApps + 1);
            place(files, gnomeApps + 2);
            for (const provider of this._providers) {
                const display = provider.display;
                // the header's launch animation looks up a real app; we have none
                if (display.providerInfo)
                    display.providerInfo.animateLaunch = () => {};
                // GNOME shows 5 rows per list section; ours may use more
                const section = SECTIONS.find(s => provider.id.endsWith(s.key)) ?? SECTIONS[0];
                if (section.rows)
                    display._getMaxDisplayedResults = () => section.rows;
            }
        } catch (e) {
            console.warn(`[Quick Run] could not arrange search sections: ${e.message}`);
        }
    }

    // GNOME's built-in app search only knows the shell language. Its results are
    // extended with Quick Run's English/German matches, so they appear in GNOME's
    // own app grid. GNOME's system actions are dropped while Quick Run lists its
    // bilingual ones (otherwise "Power Off" would show twice).
    _mergeGnomeApps() {
        if (this._gnomeApps)
            return;
        const provider = Main.overview.searchController._searchResults?._providers
            ?.find(p => p.id === 'applications');
        if (!provider)
            return;
        const ownProperty = Object.prototype.hasOwnProperty.call(provider, 'getInitialResultSet');
        const original = provider.getInitialResultSet;
        const appSys = Shell.AppSystem.get_default();
        provider.getInitialResultSet = async (terms, cancellable) => {
            let ids = await original.call(provider, terms, cancellable);
            try {
                // the engine lists its own system commands in the search when it replaces GNOME's
                // app search (same condition as in engine.js), so GNOME's would show twice
                if (this._settings.get_boolean('enable-system') &&
                    (this._settings.get_boolean('system-in-search') || this._settings.get_boolean('hide-gnome-apps')))
                    ids = ids.filter(id => appSys.lookup_app(id));
                ids = [...new Set([...ids, ...this._engine.appIds(terms.join(' '))])];
            } catch (e) {
                console.warn(`[Quick Run] app merge: ${e.message}`);
            }
            return ids;
        };
        this._gnomeApps = {provider, original, ownProperty};
    }

    _restoreGnomeApps() {
        if (!this._gnomeApps)
            return;
        const {provider, original, ownProperty} = this._gnomeApps;
        if (ownProperty)
            provider.getInitialResultSet = original;
        else
            delete provider.getInitialResultSet;
        this._gnomeApps = null;
    }

    // ------------------------------------------- other extensions' providers
    //
    // Extensions such as Ubuntu's "Web Search Provider" add results to the GNOME
    // search without any GNOME setting to turn them off. Quick Run notes which
    // extension registered which provider (from the call stack, or by finding
    // the provider on an extension object), lists them in its preferences
    // ("other-providers") and silences the ones listed in "hidden-providers".

    _watchOtherProviders() {
        const view = Main.overview.searchController._searchResults;
        if (!view || this._viewPatch)
            return;
        this._others = new Map(); // key → {provider, name}
        const self = this;
        const register = view._registerProvider;
        const unregister = view._unregisterProvider;
        view._registerProvider = function (provider) {
            const origin = self._extensionFromStack(new Error().stack);
            register.call(this, provider);
            self._noteProvider(provider, origin);
        };
        view._unregisterProvider = function (provider) {
            self._forgetProvider(provider);
            unregister.call(this, provider);
        };
        this._viewPatch = {view, register, unregister};
        for (const provider of view._providers)
            this._noteProvider(provider, this._extensionHolding(provider));
        this._publishProviders();
    }

    _unwatchOtherProviders() {
        if (!this._viewPatch)
            return;
        const {view} = this._viewPatch;
        delete view._registerProvider; // back to the prototype methods
        delete view._unregisterProvider;
        for (const {provider} of this._others.values())
            this._setSilenced(provider, false);
        this._viewPatch = null;
        this._others = null;
    }

    _extensionFromStack(stack) {
        for (const m of (stack ?? '').matchAll(/\/extensions\/([^/\s]+@[^/\s]+)\//g)) {
            if (m[1] !== this.uuid)
                return m[1];
        }
        return null;
    }

    /** For providers registered before Quick Run: which extension object holds it? */
    _extensionHolding(provider) {
        for (const [uuid, ext] of Main.extensionManager._extensions ?? []) {
            const obj = ext.stateObj;
            if (uuid !== this.uuid && obj && Object.values(obj).includes(provider))
                return uuid;
        }
        return null;
    }

    _noteProvider(provider, origin) {
        // Only providers that an extension registered: GNOME's own remote providers
        // have no origin (some extensions call theirs "remote" too, so that flag
        // cannot be used to tell them apart).
        if (!this._others || !origin || provider.id === 'applications' ||
            String(provider.id ?? '').startsWith(this.uuid))
            return;
        const name = Main.extensionManager.lookup(origin)?.metadata?.name ?? origin;
        this._others.set(origin, {provider, name});
        this._setSilenced(provider, this._settings.get_strv('hidden-providers').includes(origin));
        this._publishProviders();
    }

    _forgetProvider(provider) {
        if (!this._others)
            return;
        for (const [key, entry] of this._others) {
            if (entry.provider === provider) {
                this._setSilenced(provider, false);
                this._others.delete(key);
            }
        }
        this._publishProviders();
    }

    _applyHiddenProviders() {
        const hidden = this._settings.get_strv('hidden-providers');
        for (const [key, {provider}] of this._others ?? [])
            this._setSilenced(provider, hidden.includes(key));
    }

    _setSilenced(provider, silenced) {
        this._silenced ??= new WeakMap();
        const saved = this._silenced.get(provider);
        if (silenced && !saved) {
            const own = name => Object.prototype.hasOwnProperty.call(provider, name);
            this._silenced.set(provider, {
                initial: own('getInitialResultSet') ? provider.getInitialResultSet : null,
                sub: own('getSubsearchResultSet') ? provider.getSubsearchResultSet : null,
            });
            provider.getInitialResultSet = () => Promise.resolve([]);
            provider.getSubsearchResultSet = () => Promise.resolve([]);
        } else if (!silenced && saved) {
            for (const [name, fn] of [['getInitialResultSet', saved.initial], ['getSubsearchResultSet', saved.sub]]) {
                if (fn)
                    provider[name] = fn;
                else
                    delete provider[name];
            }
            this._silenced.delete(provider);
        }
    }

    /** Remembers every provider seen so far, so the preferences can list them. */
    _publishProviders() {
        if (!this._others)
            return;
        let known = [];
        try {
            known = JSON.parse(this._settings.get_string('other-providers') || '[]');
        } catch {
            // broken setting: start with an empty list
        }
        const byKey = new Map(known.map(e => [e.key, {...e, active: false}]));
        for (const [key, {name}] of this._others)
            byKey.set(key, {key, name, active: true});
        const json = JSON.stringify([...byKey.values()].sort((a, b) => a.name.localeCompare(b.name)));
        if (json !== this._settings.get_string('other-providers'))
            this._settings.set_string('other-providers', json);
    }

    _removeProvider() {
        if (!this._providers)
            return;
        for (const provider of this._providers)
            Main.overview.searchController.removeProvider(provider);
        this._providers = null;
    }

    _openPopupFromOverview(text, options = {}) {
        // The shell hides the overview right after launchSearch(); open once done.
        if (this._overviewHiddenId)
            Main.overview.disconnect(this._overviewHiddenId);
        this._overviewHiddenId = Main.overview.connect('hidden', () => {
            Main.overview.disconnect(this._overviewHiddenId);
            this._overviewHiddenId = 0;
            this._popup?.open(text, options);
        });
    }

    // -------------------------------------------------------------- shortcut

    _bindKey() {
        if (this._keybound)
            return;
        this._freeWmBindings();
        Main.wm.addKeybinding('popup-shortcut', this._settings,
            Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW | Shell.ActionMode.POPUP,
            () => this._togglePopup());
        this._keybound = true;
    }

    _togglePopup() {
        if (Main.overview.visible && !this._popup.isOpen) {
            Main.overview.hide();
            this._openPopupFromOverview('');
        } else {
            this._popup.toggle();
        }
    }

    // ------------------------------------------- actions for other extensions

    // Quick Actions (keyboard shortcuts) can open the popup, also with a prefix already
    // typed; see core/actions.js.
    _startActions() {
        const get = key => (key.startsWith('enable-') ? this._settings.get_boolean(key) : this._settings.get_string(key));
        try {
            this._actions = new ActionsService(PROVIDER, {
                list: () => quickRunActions(get),
                activate: id => {
                    const text = popupText(id, get);
                    if (text === null || !this._popup)
                        return false;
                    if (text === '') {
                        this._togglePopup();
                    } else if (Main.overview.visible) {
                        Main.overview.hide();
                        this._openPopupFromOverview(text, {typed: true});
                    } else {
                        this._popup.open(text, {typed: true});
                    }
                    return true;
                },
            });
        } catch (e) {
            console.warn(`Quick Run: actions for other extensions are not available: ${e.message}`);
            this._actions = null;
            return;
        }
        // labels follow the language, the list follows the feature switches
        this._settingsIds.push(...['language', 'enable-web', 'enable-shell', 'enable-emoji'].map(key =>
            this._settings.connect(`changed::${key}`, () => this._actions?.changed())));
    }

    _unbindKey() {
        if (!this._keybound)
            return;
        Main.wm.removeKeybinding('popup-shortcut');
        this._keybound = false;
        this._restoreWmBindings();
    }

    // Alt+Space is GNOME's window-menu shortcut. While we use the same
    // accelerator, temporarily remove it there and remember what we removed
    // (in our own settings, so it survives a shell crash).
    _freeWmBindings() {
        const ours = this._settings.get_strv('popup-shortcut');
        const wm = new Gio.Settings({schema_id: WM_SCHEMA});
        const current = wm.get_strv(WM_KEY);
        const clash = current.filter(a => ours.includes(a));
        if (clash.length === 0)
            return;
        const freed = new Set([...this._settings.get_strv('freed-wm-bindings'), ...clash]);
        this._settings.set_strv('freed-wm-bindings', [...freed]);
        wm.set_strv(WM_KEY, current.filter(a => !clash.includes(a)));
    }

    _restoreWmBindings() {
        const freed = this._settings.get_strv('freed-wm-bindings');
        if (freed.length === 0 || this._keybound)
            return;
        const wm = new Gio.Settings({schema_id: WM_SCHEMA});
        const current = wm.get_strv(WM_KEY);
        wm.set_strv(WM_KEY, [...current, ...freed.filter(a => !current.includes(a))]);
        this._settings.set_strv('freed-wm-bindings', []);
    }
}
