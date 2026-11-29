// SPDX-License-Identifier: GPL-2.0-or-later
//
// Overview search provider: shows Quick Run results in the normal Super search.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

function emojiActor(emoji, size) {
    return new St.Label({
        text: emoji,
        style: `font-size: ${Math.round(size * 0.8)}px; text-align: center;`,
        width: size,
        height: size,
        y_align: Clutter.ActorAlign.CENTER,
    });
}

export class QuickRunSearchProvider {
    constructor(extension, engine, onHeaderClicked) {
        this._engine = engine;
        this._results = new Map();
        this._onHeaderClicked = onHeaderClicked;

        this.id = extension.uuid;
        this.isRemoteProvider = false;
        this.canLaunchSearch = true; // clicking the header opens the popup

        // GNOME renders providers with an appInfo as a list with a header.
        // A minimal stand-in is enough for what the shell calls on it.
        const icon = Gio.FileIcon.new(extension.dir.resolve_relative_path('icons/quickrun-symbolic.svg'));
        this.appInfo = {
            get_name: () => 'Quick Run',
            get_icon: () => icon,
            get_id: () => extension.uuid,
            should_show: () => true,
        };
    }

    async _search(terms, cancellable) {
        const query = terms.join(' ');
        const results = this._engine.query(query, 'search');
        let extra = [];
        try {
            extra = await this._engine.queryAsync(query, 'search', cancellable, results);
        } catch (e) {
            if (!cancellable?.is_cancelled())
                console.warn(`[Quick Run] async search: ${e.message}`);
        }
        const all = [...results, ...extra].sort((x, y) => y.score - x.score);
        this._results.clear();
        for (const r of all)
            this._results.set(r.id, r);
        return all.map(r => r.id);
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
            this._onHeaderClicked?.(r.fill);
            Main.overview.hide();
            return;
        }
        // copy-type results keep the overview open, everything else closes it
        if (!(r.keepOverview ?? Boolean(r.copy)))
            Main.overview.hide();
        r.activate();
    }

    launchSearch(terms) {
        this._onHeaderClicked?.(terms.join(' '));
    }
}
