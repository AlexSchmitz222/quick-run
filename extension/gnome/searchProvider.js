// SPDX-License-Identifier: GPL-2.0-or-later
//
// Overview search providers. GNOME shows at most 5 rows per list section, so
// Quick Run registers one provider per section:
//   main   – answers and commands (list, up to 10 rows)
//   emoji  – emoji (grid, like the Characters app)
//   apps   – only when not merged into GNOME's own app grid (grid)
//   files  – files and folders (list)

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {_} from '../core/i18n.js';

function emojiActor(emoji, size) {
    return new St.Label({
        text: emoji,
        style: `font-size: ${Math.round(size * 0.75)}px; text-align: center;`,
        width: size,
        height: size,
        y_align: Clutter.ActorAlign.CENTER,
    });
}

/** Stand-in for the app info GNOME uses to draw a list section's header. */
function headerInfo(id, name, icon) {
    return {
        get_name: () => name(),
        get_icon: () => icon,
        get_id: () => id,
        should_show: () => true,
    };
}

export const SECTIONS = [
    {key: 'main', grid: false, rows: 10},
    {key: 'emoji', grid: true},
    {key: 'apps', grid: true},
    {key: 'files', grid: false, rows: 8},
];

export class QuickRunSearchProvider {
    /**
     * @param {object} extension
     * @param {object} engine
     * @param {object} section - entry of SECTIONS
     * @param {function(string)} openPopup - opens the popup with a query
     */
    constructor(extension, engine, section, openPopup) {
        this._engine = engine;
        this._section = section;
        this._results = new Map();
        this._openPopup = openPopup;

        this.id = section.key === 'main' ? extension.uuid : `${extension.uuid}-${section.key}`;
        this.isRemoteProvider = false;
        this.canLaunchSearch = !section.grid; // header click opens the popup

        // GNOME draws providers with an appInfo as a list with a header,
        // providers without one as an icon grid.
        if (section.key === 'main') {
            const icon = Gio.FileIcon.new(extension.dir.resolve_relative_path('icons/quick-run-symbolic.svg'));
            this.appInfo = headerInfo(this.id, () => 'Quick Run', icon);
        } else if (section.key === 'files') {
            this.appInfo = headerInfo(this.id, () => _('Files & folders'),
                new Gio.ThemedIcon({name: 'system-file-manager'}));
        }
    }

    async _search(terms, cancellable) {
        const all = await this._engine.searchAll(terms.join(' '), cancellable);
        const mine = all.filter(r => (r.section ?? 'main') === this._section.key);
        this._results.clear();
        for (const r of mine)
            this._results.set(r.id, r);
        return mine.map(r => r.id);
    }

    getInitialResultSet(terms, cancellable) {
        return this._search(terms, cancellable);
    }

    getSubsearchResultSet(_previous, terms, cancellable) {
        return this._search(terms, cancellable);
    }

    getResultMetas(ids, _cancellable) {
        const metas = ids.map(id => this._results.get(id)).filter(Boolean).map(r => ({
            id: r.id,
            name: r.title,
            description: r.subtitle,
            createIcon: size => r.emoji ? emojiActor(r.emoji, size) : new St.Icon({
                ...(typeof r.icon === 'string' ? {icon_name: r.icon} : {gicon: r.icon}),
                icon_size: size,
            }),
        }));
        return Promise.resolve(metas);
    }

    filterResults(results, max) {
        return results.slice(0, max);
    }

    activateResult(id, _terms) {
        const r = this._results.get(id);
        if (!r)
            return;
        if (typeof r.fill === 'string') {
            // help entry: continue in the popup with the example prefix
            this._openPopup?.(r.fill);
            Main.overview.hide();
            return;
        }
        // copy-type results keep the overview open, everything else closes it
        if (!(r.keepOverview ?? Boolean(r.copy)))
            Main.overview.hide();
        r.activate();
    }

    launchSearch(terms) {
        this._openPopup?.(terms.join(' '));
    }
}
