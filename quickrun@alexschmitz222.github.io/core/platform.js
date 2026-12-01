// SPDX-License-Identifier: GPL-2.0-or-later
//
// The contract between Quick Run's desktop-neutral core and a desktop adapter.
//
// Everything in core/ is plain ES modules without gi:// or resource:// imports,
// so it runs under GJS (GNOME Shell) and node alike. All access to the desktop
// goes through one `platform` object that the frontend passes to the Engine.
// gnome/platform.js implements it for GNOME Shell; a KDE Plasma frontend (e.g. a
// KRunner D-Bus runner) would implement the same object and reuse core/ as is.
//
// Values the core does not interpret are opaque: icons (theme icon name string or
// a toolkit icon object), cancellables (passed through to the adapter).
//
// This file only documents the contract; it exports a helper to check an adapter.

/**
 * @typedef {object} Platform
 *
 * @property {object} settings
 * @property {function(string): *} settings.get - value of a setting (bool, string, string[])
 * @property {function(string, *): void} settings.set
 *
 * @property {function(*): boolean} isCancelled - is this cancellable cancelled?
 * @property {function(*, function): void} onCancelled - run fn when it gets cancelled
 *
 * @property {function(string): void} copy - text to the clipboard, with visible feedback
 * @property {function(string): void} paste - text to the clipboard and into the focused window
 * @property {function(string): void} open - open a URI with its default handler
 * @property {function(string[]): void} spawn - start a process (argv), no waiting
 * @property {function(string): boolean} hasProgram - is an executable on PATH?
 * @property {function(string): boolean} hasUriHandler - is there an app for this URI scheme?
 * @property {Object<string, function(): void>} system - lock, suspend, logout, reboot, powerOff
 *
 * @property {object} apps
 * @property {function(): Array<{id: string, terms: string[]}>} apps.entries -
 *   installed apps with their search terms (see core/apps.js appTerms())
 * @property {function(string): string[]} apps.nativeSearch - app ids ranked by the
 *   desktop's own app search ([] if there is none)
 * @property {function(string): ({name, description, icon, activate}|null)} apps.info
 * @property {function(string): *} apps.iconFor - icon of the first app whose id contains the text
 *
 * @property {object} files
 * @property {string} files.home
 * @property {function(string, string, object, *): Promise<Array|null>} files.queryIndex -
 *   (text, kind, {excludeNoise}, cancellable) → rows {path, isDir, mtime} from the
 *   desktop's file index, or null if there is none
 * @property {function(string, string, number, *): Promise<Array>} files.find -
 *   (text, kind, maxDepth, cancellable) → rows from a file system scan below home
 * @property {function(string, *): Promise<Array<{name, isDir, hidden}>>} files.listDir
 * @property {function(string): boolean} files.isDir
 * @property {function(string, boolean): *} files.icon
 * @property {function(string): void} files.open - open a path
 * @property {function(string): void} files.showInFolder - file manager with the item selected
 *
 * @property {object} emoji
 * @property {function(): (import('./emoji.js').EmojiIndex|null)} emoji.current - loaded index or null
 * @property {function(): Promise<import('./emoji.js').EmojiIndex|null>} emoji.ready
 *
 * @property {object} media
 * @property {function(*): Promise<Array>} media.players - MPRIS players, see core/media.js
 * @property {function(string, string): Promise} media.call - (busName, action)
 * @property {function(object): *} media.icon - icon for a player
 */

const REQUIRED = [
    'settings.get', 'settings.set', 'isCancelled', 'onCancelled', 'copy', 'paste', 'open',
    'spawn', 'hasProgram', 'hasUriHandler', 'system.lock', 'system.suspend', 'system.logout',
    'system.reboot', 'system.powerOff', 'apps.entries', 'apps.nativeSearch', 'apps.info',
    'apps.iconFor', 'files.queryIndex', 'files.find', 'files.listDir', 'files.isDir',
    'files.icon', 'files.open', 'files.showInFolder', 'emoji.current', 'emoji.ready',
    'media.players', 'media.call', 'media.icon',
];

/** @returns {string[]} the members an adapter is missing (empty = complete) */
export function missingMembers(platform) {
    const missing = REQUIRED.filter(path => {
        const value = path.split('.').reduce((o, k) => o?.[k], platform);
        return typeof value !== 'function';
    });
    if (typeof platform?.files?.home !== 'string')
        missing.push('files.home');
    return missing;
}
