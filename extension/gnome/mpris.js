// SPDX-License-Identifier: GPL-2.0-or-later
//
// GNOME adapter: MPRIS players on the session bus via Gio (platform.media).

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {sortPlayers} from '../core/media.js';

const MPRIS_PREFIX = 'org.mpris.MediaPlayer2.';
const MPRIS_PATH = '/org/mpris/MediaPlayer2';
const PLAYER_IFACE = 'org.mpris.MediaPlayer2.Player';

Gio._promisify(Gio.DBusConnection.prototype, 'call');

function unpack(v) {
    return v?.recursiveUnpack?.() ?? v;
}

/**
 * Running players with their state, playing ones first.
 * @returns {Promise<Array<{busName, identity, desktopEntry, status, title, artist, album,
 *   artUrl, canNext, canPrevious, canPlay, canPause}>>}
 */
export async function listPlayers(cancellable = null) {
    const bus = Gio.DBus.session;
    const [names] = (await bus.call('org.freedesktop.DBus', '/org/freedesktop/DBus',
        'org.freedesktop.DBus', 'ListNames', null, new GLib.VariantType('(as)'),
        Gio.DBusCallFlags.NONE, 1000, cancellable)).deepUnpack();
    const players = [];
    for (const busName of names.filter(n => n.startsWith(MPRIS_PREFIX))) {
        try {
            const getAll = async iface => unpack((await bus.call(busName, MPRIS_PATH,
                'org.freedesktop.DBus.Properties', 'GetAll', new GLib.Variant('(s)', [iface]),
                new GLib.VariantType('(a{sv})'), Gio.DBusCallFlags.NONE, 1000, cancellable)).get_child_value(0));
            const [root, player] = await Promise.all([getAll('org.mpris.MediaPlayer2'), getAll(PLAYER_IFACE)]);
            const meta = player.Metadata ?? {};
            const artist = meta['xesam:artist'];
            players.push({
                busName,
                identity: root.Identity ?? busName.slice(MPRIS_PREFIX.length).split('.')[0],
                desktopEntry: root.DesktopEntry ?? null,
                status: player.PlaybackStatus ?? 'Stopped',
                title: meta['xesam:title'] ?? '',
                artist: Array.isArray(artist) ? artist.join(', ') : (artist ?? ''),
                album: meta['xesam:album'] ?? '',
                artUrl: meta['mpris:artUrl'] ?? '',
                canNext: player.CanGoNext ?? true,
                canPrevious: player.CanGoPrevious ?? true,
                canPlay: player.CanPlay ?? true,
                canPause: player.CanPause ?? true,
            });
        } catch (e) {
            if (cancellable?.is_cancelled())
                throw e;
            // player vanished or does not answer: skip it
        }
    }
    return sortPlayers(players);
}

/** Calls an MPRIS player method (Play, Pause, PlayPause, Stop, Next, Previous). */
export function callPlayer(busName, action) {
    return Gio.DBus.session.call(busName, MPRIS_PATH, PLAYER_IFACE, action,
        null, null, Gio.DBusCallFlags.NONE, 2000, null);
}
