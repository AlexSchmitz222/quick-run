// SPDX-License-Identifier: GPL-2.0-or-later
//
// The PowerToys-Run-style popup: a small search box with a result list.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {ensureActorVisibleInScrollView} from 'resource:///org/gnome/shell/misc/animationUtils.js';

import {_} from '../core/i18n.js';
import {headerRow} from './settingsButton.js';
import {icon as namedIcon} from './icons.js';

const MAX_RESULTS = 9;
const MAX_HELP_RESULTS = 20;
const ASYNC_DELAY_MS = 120;
const PANEL_WIDTH = 680;

const ResultRow = GObject.registerClass(
class ResultRow extends St.Button {
    constructor(result) {
        super({
            style_class: 'quick-run-row',
            x_expand: true,
            can_focus: false,
            track_hover: true,
        });
        this.result = result;

        const box = new St.BoxLayout({style_class: 'quick-run-row-box', x_expand: true});
        box.add_child(result.emoji
            ? new St.Label({
                text: result.emoji,
                style_class: 'quick-run-row-emoji',
                y_align: Clutter.ActorAlign.CENTER,
            })
            : new St.Icon({
                gicon: typeof result.icon === 'string' ? namedIcon(result.icon) : result.icon,
                style_class: 'quick-run-row-icon',
                icon_size: 28,
                y_align: Clutter.ActorAlign.CENTER,
            }));

        const text = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const title = new St.Label({text: result.title, style_class: 'quick-run-row-title'});
        title.clutter_text.ellipsize = 3; // Pango.EllipsizeMode.END
        text.add_child(title);
        if (result.subtitle) {
            const sub = new St.Label({text: result.subtitle, style_class: 'quick-run-row-subtitle'});
            sub.clutter_text.ellipsize = 3;
            text.add_child(sub);
        }
        box.add_child(text);
        this.set_child(box);
    }

    setSelected(selected) {
        if (selected)
            this.add_style_pseudo_class('selected');
        else
            this.remove_style_pseudo_class('selected');
    }
});

export class QuickRunPopup {
    /** onSettings: opens the preferences (the gear in the header). */
    constructor(engine, platform, onSettings) {
        this._engine = engine;
        this._platform = platform;
        this._onSettings = onSettings;
        this._grab = null;
        this._rows = [];
        this._selected = 0;
        this._buildUi();
    }

    _buildUi() {
        // Full-screen transparent catcher: clicking outside closes the popup.
        this._backdrop = new St.Widget({
            style_class: 'quick-run-backdrop',
            reactive: true,
            visible: false,
            x: 0, y: 0,
        });
        this._backdrop.connect('button-press-event', (_a, event) => {
            const [x, y] = event.get_coords();
            const [px, py] = this._panel.get_transformed_position();
            const [pw, ph] = this._panel.get_transformed_size();
            if (x < px || x > px + pw || y < py || y > py + ph)
                this.close();
            return Clutter.EVENT_PROPAGATE;
        });

        this._panel = new St.BoxLayout({
            style_class: 'quick-run-panel',
            orientation: Clutter.Orientation.VERTICAL,
            width: PANEL_WIDTH,
        });
        this._backdrop.add_child(this._panel);

        this._entry = new St.Entry({
            style_class: 'quick-run-entry',
            can_focus: true,
            x_expand: true,
            primary_icon: new St.Icon({gicon: namedIcon('edit-find-symbolic'), style_class: 'quick-run-entry-icon'}),
        });
        // name and settings button above the search box
        this._panel.add_child(headerRow('quick-run', 'Quick Run', () => {
            this.close();
            this._onSettings();
        }));
        this._panel.add_child(this._entry);

        this._list = new St.BoxLayout({
            style_class: 'quick-run-list',
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
            visible: false,
        });
        // scrolls when the list is taller than ~70 % of the screen (e.g. "help")
        this._scroll = new St.ScrollView({
            style_class: 'quick-run-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            overlay_scrollbars: true,
            x_expand: true,
            visible: false,
        });
        this._scroll.set_child(this._list);
        this._panel.add_child(this._scroll);

        this._hint = new St.Label({
            style_class: 'quick-run-hint',
            visible: false,
        });
        this._panel.add_child(this._hint);

        this._entry.clutter_text.connect('text-changed', () => this._update());
        this._entry.clutter_text.connect('key-press-event', (_a, e) => this._onKey(e));

        Main.layoutManager.addTopChrome(this._backdrop);
    }

    get isOpen() {
        return this._backdrop.visible;
    }

    toggle() {
        if (this.isOpen)
            this.close();
        else
            this.open();
    }

    /**
     * @param {string} text  initial query
     * @param {object} [options]
     * @param {boolean} [options.typed]  the text is a typed prefix (e.g. '? ' from a Quick
     *   Actions shortcut): put the cursor behind it instead of selecting it
     */
    open(text = '', {typed = false} = {}) {
        if (this.isOpen) {
            if (text) {
                this._entry.set_text(text);
                if (typed)
                    this._entry.clutter_text.set_cursor_position(-1);
            }
            return;
        }
        const monitor = Main.layoutManager.currentMonitor;
        this._backdrop.set_position(monitor.x, monitor.y);
        this._backdrop.set_size(monitor.width, monitor.height);
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const width = Math.min(PANEL_WIDTH * scale, monitor.width - 32 * scale);
        this._panel.width = width;
        const top = Math.round(monitor.height * 0.2);
        this._panel.set_position(Math.round((monitor.width - width) / 2), top);
        // list may use the space down to ~8 % above the bottom edge
        const maxList = Math.max(200, Math.round(monitor.height * 0.72 - 160 * scale));
        this._scroll.style = `max-height: ${Math.round(maxList / scale)}px;`;

        this._entry.hint_text = _('Calculate, apps, files, :emoji …   “help” lists everything');
        this._backdrop.show();
        this._grab = Main.pushModal(this._backdrop, {actionMode: Shell.ActionMode.POPUP});
        if (!this._grab) {
            this._backdrop.hide();
            return;
        }
        this._entry.set_text(text);
        this._update();
        global.stage.set_key_focus(this._entry);
        if (typed)
            this._entry.clutter_text.set_cursor_position(-1);
        else
            this._entry.clutter_text.set_selection(0, -1);
    }

    close() {
        if (!this.isOpen)
            return;
        if (this._grab) {
            Main.popModal(this._grab);
            this._grab = null;
        }
        this._asyncCancellable?.cancel();
        if (this._asyncTimeoutId) {
            GLib.source_remove(this._asyncTimeoutId);
            this._asyncTimeoutId = 0;
        }
        this._backdrop.hide();
        this._entry.set_text('');
    }

    _update() {
        const text = this._entry.get_text();
        this._userSelected = false;
        const results = this._engine.query(text, 'popup');
        this._render(results);

        // Files/folders arrive asynchronously; debounce typing and cancel
        // whatever is still running for the previous input.
        this._asyncCancellable?.cancel();
        if (this._asyncTimeoutId)
            GLib.source_remove(this._asyncTimeoutId);
        const cancellable = new Gio.Cancellable();
        this._asyncCancellable = cancellable;
        this._asyncTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ASYNC_DELAY_MS, () => {
            this._asyncTimeoutId = 0;
            this._engine.queryAsync(text, 'popup', cancellable, results).then(extra => {
                if (cancellable.is_cancelled() || !this.isOpen || extra.length === 0 ||
                    this._entry.get_text() !== text)
                    return;
                // keep the selection only if the user moved it with the keyboard;
                // otherwise the best result (which may have just arrived) is selected
                const selectedId = this._userSelected ? this._rows[this._selected]?.result.id : null;
                const merged = [...results, ...extra].sort((x, y) => y.score - x.score);
                this._render(merged, selectedId);
            }).catch(e => {
                if (!cancellable.is_cancelled())
                    console.error('[Quick Run] async results', e);
            });
            return GLib.SOURCE_REMOVE;
        });
    }

    _render(results, keepSelectedId = null) {
        const isHelp = results.length > 0 && results.every(r => typeof r.fill === 'string');
        results = results.slice(0, isHelp ? MAX_HELP_RESULTS : MAX_RESULTS);
        this._list.destroy_all_children();
        this._rows = results.map((r, i) => {
            const row = new ResultRow(r);
            row.connect('clicked', () => {
                this._selected = i;
                this._activateSelected();
            });
            row.connect('notify::hover', () => {
                if (row.hover)
                    this._select(i);
            });
            this._list.add_child(row);
            return row;
        });
        this._list.visible = this._rows.length > 0;
        this._scroll.visible = this._rows.length > 0;
        this._hint.visible = this._rows.length > 0;
        const keep = keepSelectedId ? results.findIndex(r => r.id === keepSelectedId) : -1;
        this._select(Math.max(0, keep));
    }

    _updateHint() {
        const r = this._rows[this._selected]?.result;
        const parts = [typeof r?.fill === 'string' ? _('↵ Use') : _('↵ Run')];
        if (r?.completion)
            parts.push(_('Tab Complete'));
        if (r?.activateAlt)
            parts.push(_('Ctrl+↵ Show in folder'));
        parts.push(_('Ctrl+C Copy'), _('Esc Close'));
        this._hint.text = parts.join('   ·   ');
    }

    _select(i) {
        if (this._rows.length === 0)
            return;
        this._selected = (i + this._rows.length) % this._rows.length;
        this._rows.forEach((row, j) => row.setSelected(j === this._selected));
        const selected = this._rows[this._selected];
        if (selected && this._scroll.visible)
            ensureActorVisibleInScrollView(this._scroll, selected);
        this._updateHint();
    }

    _activateSelected(alt = false) {
        const row = this._rows[this._selected];
        if (!row)
            return;
        const {result} = row;
        if (alt && !result.activateAlt)
            return;
        if (typeof result.fill === 'string') {
            // help entries: continue typing with the example prefix
            this._entry.set_text(result.fill);
            this._entry.clutter_text.set_cursor_position(-1);
            this._entry.clutter_text.set_selection(-1, -1);
            return;
        }
        // Close first so the launched app/terminal receives focus.
        this.close();
        GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            try {
                if (alt)
                    result.activateAlt();
                else
                    result.activate();
            } catch (e) {
                console.error('[Quick Run] activate', e);
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _onKey(event) {
        const sym = event.get_key_symbol();
        const ctrl = (event.get_state() & Clutter.ModifierType.CONTROL_MASK) !== 0;

        switch (sym) {
        case Clutter.KEY_Escape:
            this.close();
            return Clutter.EVENT_STOP;
        case Clutter.KEY_Tab: {
            // Tab completes a path ("~/Doc" → "~/Documents/"), otherwise moves down
            const completion = this._rows[this._selected]?.result.completion;
            if (completion) {
                this._entry.set_text(completion);
                this._entry.clutter_text.set_cursor_position(-1);
                this._entry.clutter_text.set_selection(-1, -1);
            } else {
                this._select(this._selected + 1);
                this._userSelected = true;
            }
            return Clutter.EVENT_STOP;
        }
        case Clutter.KEY_Down:
            this._select(this._selected + 1);
            this._userSelected = true;
            return Clutter.EVENT_STOP;
        case Clutter.KEY_Up:
        case Clutter.KEY_ISO_Left_Tab:
            this._select(this._selected - 1);
            this._userSelected = true;
            return Clutter.EVENT_STOP;
        case Clutter.KEY_Return:
        case Clutter.KEY_KP_Enter:
            this._activateSelected(ctrl);
            return Clutter.EVENT_STOP;
        }

        if (ctrl && (sym === Clutter.KEY_c || sym === Clutter.KEY_C)) {
            // Ctrl+C copies the result, unless the user selected text in the entry.
            const sel = this._entry.clutter_text.get_selection();
            const result = this._rows[this._selected]?.result;
            if (!sel && result) {
                this._platform.copy(result.copy ?? result.title);
                this.close();
                return Clutter.EVENT_STOP;
            }
        }
        return Clutter.EVENT_PROPAGATE;
    }

    destroy() {
        this.close();
        Main.layoutManager.removeChrome(this._backdrop);
        this._backdrop.destroy();
    }
}
