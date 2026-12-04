// SPDX-License-Identifier: GPL-2.0-or-later
//
// Actions Quick Run offers to other extensions (e.g. keyboard shortcuts in Quick Actions)
// through the D-Bus interface io.github.alexschmitz222.Actions1: open the popup, optionally
// with a prefix already typed. Desktop-neutral; the D-Bus part is gnome/actions.js.
// Contract: Quick Actions, HACKING.md "Actions1".

import {_} from './i18n.js';

export const PROVIDER = 'QuickRun';

/** id → feature switch it needs (null = always) and prefix setting it types. */
const ACTIONS = [
    {id: 'open-popup', feature: null, prefixKey: null, label: () => _('Show Quick Run')},
    {id: 'web-search', feature: 'enable-web', prefixKey: 'web-prefix', label: () => _('Search the web with Quick Run')},
    {id: 'run-command', feature: 'enable-shell', prefixKey: 'shell-prefix', label: () => _('Run a shell command with Quick Run')},
    {id: 'emoji', feature: 'enable-emoji', prefixKey: 'emoji-prefix', label: () => _('Search emoji with Quick Run')},
];

/**
 * The offered actions: [[id, 'activate', label]] for the features that are switched on.
 * `get(key)` reads a setting (boolean feature switches).
 */
export function quickRunActions(get) {
    return ACTIONS.filter(a => !a.feature || get(a.feature))
        .map(a => [a.id, 'activate', a.label()]);
}

/**
 * Text to open the popup with for an action ('' = empty), or null when the action is unknown
 * or its feature is switched off. `get(key)` reads a setting.
 */
export function popupText(id, get) {
    const action = ACTIONS.find(a => a.id === id);
    if (!action || (action.feature && !get(action.feature)))
        return null;
    if (!action.prefixKey)
        return '';
    const prefix = get(action.prefixKey) || '';
    return prefix ? `${prefix} ` : '';
}
