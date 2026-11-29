// SPDX-License-Identifier: GPL-2.0-or-later
//
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {Engine} from './lib/engine.js';
import {setTranslator} from './lib/i18n.js';
import {applyLanguage} from './lib/language.js';
import {QuickRunPopup} from './lib/popup.js';
import {QuickRunSearchProvider} from './lib/searchProvider.js';

const WM_SCHEMA = 'org.gnome.desktop.wm.keybindings';
const WM_KEY = 'activate-window-menu';

export default class QuickRunExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        applyLanguage(this, this._settings.get_string('language'));
        this._engine = new Engine(this._settings, this.path);
        this._popup = null;
        this._provider = null;
        this._keybound = false;

        this._settingsIds = [
            this._settings.connect('changed::mode', () => this._apply()),
            this._settings.connect('changed::hide-gnome-apps', () => this._apply()),
            this._settings.connect('changed::language',
                () => applyLanguage(this, this._settings.get_string('language'))),
            this._settings.connect('changed::popup-shortcut', () => {
                this._unbindKey();
                this._apply();
            }),
        ];
        this._restoreWmBindings(); // in case the shell crashed last time
        this._apply();
    }

    disable() {
        this._settingsIds?.forEach(id => this._settings.disconnect(id));
        this._settingsIds = null;
        this._restoreGnomeApps();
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
        this._settings = null;
        setTranslator();
    }

    _apply() {
        const mode = this._settings.get_string('mode');
        const wantSearch = mode === 'search' || mode === 'both';
        const wantPopup = mode === 'popup' || mode === 'both';

        if (wantSearch)
            this._addProvider();
        else
            this._removeProvider();

        // Only hide GNOME's app results while ours are shown in their place.
        if (wantSearch && this._settings.get_boolean('hide-gnome-apps'))
            this._hideGnomeApps();
        else
            this._restoreGnomeApps();

        // The popup also backs the "click on the Quick Run header" action, so it
        // is created whenever anything is enabled; only the shortcut depends on mode.
        this._popup ??= new QuickRunPopup(this._engine);
        if (wantPopup)
            this._bindKey();
        else
            this._unbindKey();
    }

    // ------------------------------------------------------- search provider

    _addProvider() {
        if (this._provider)
            return;
        this._provider = new QuickRunSearchProvider(this, this._engine,
            text => this._openPopupFromOverview(text));
        const controller = Main.overview.searchController;
        controller.addProvider(this._provider);

        // Put our section at the top, so "Enter" picks the calculator result.
        try {
            const view = controller._searchResults;
            const list = view._providers;
            list.splice(list.indexOf(this._provider), 1);
            list.unshift(this._provider);
            const display = this._provider.display;
            display.get_parent().set_child_at_index(display, 0);
            // The header's launch animation looks up a real app; we have none.
            if (display.providerInfo)
                display.providerInfo.animateLaunch = () => {};
        } catch (e) {
            console.warn(`[Quick Run] could not reorder search provider: ${e.message}`);
        }
    }

    // GNOME's built-in app search (apps + system actions) has no off switch.
    // Instead of unregistering it (which destroys its UI), make it return
    // nothing while Quick Run's bilingual app results stand in.
    _hideGnomeApps() {
        if (this._gnomeApps)
            return;
        const provider = Main.overview.searchController._searchResults?._providers
            ?.find(p => p.id === 'applications');
        if (!provider)
            return;
        this._gnomeApps = {
            provider,
            initial: provider.getInitialResultSet,
            sub: provider.getSubsearchResultSet,
        };
        provider.getInitialResultSet = () => Promise.resolve([]);
        provider.getSubsearchResultSet = () => Promise.resolve([]);
    }

    _restoreGnomeApps() {
        if (!this._gnomeApps)
            return;
        const {provider, initial, sub} = this._gnomeApps;
        provider.getInitialResultSet = initial;
        provider.getSubsearchResultSet = sub;
        this._gnomeApps = null;
    }

    _removeProvider() {
        if (!this._provider)
            return;
        Main.overview.searchController.removeProvider(this._provider);
        this._provider = null;
    }

    _openPopupFromOverview(text) {
        // The shell hides the overview right after launchSearch(); open once done.
        if (this._overviewHiddenId)
            Main.overview.disconnect(this._overviewHiddenId);
        this._overviewHiddenId = Main.overview.connect('hidden', () => {
            Main.overview.disconnect(this._overviewHiddenId);
            this._overviewHiddenId = 0;
            this._popup?.open(text);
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
            () => {
                if (Main.overview.visible && !this._popup.isOpen) {
                    Main.overview.hide();
                    this._openPopupFromOverview('');
                } else {
                    this._popup.toggle();
                }
            });
        this._keybound = true;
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
