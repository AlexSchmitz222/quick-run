// SPDX-License-Identifier: GPL-2.0-or-later
//
// Media player control via MPRIS (Spotify, Firefox, Rhythmbox, VLC, … – every
// player that registers org.mpris.MediaPlayer2.* on the session bus) and
// Spotify search through spotify: URIs.
//
// Only uses Gio/GLib, so parsing and player discovery can be tested with `gjs -m`.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const MPRIS_PREFIX = 'org.mpris.MediaPlayer2.';
const MPRIS_PATH = '/org/mpris/MediaPlayer2';
const PLAYER_IFACE = 'org.mpris.MediaPlayer2.Player';

Gio._promisify(Gio.DBusConnection.prototype, 'call');

// Words in English and German. A command matches when the input is the word
// itself or a prefix of it with at least 3 letters ("pau" → pause).
export const COMMANDS = [
    {action: 'PlayPause', words: ['play pause', 'playpause', 'toggle', 'abspielen pause']},
    {action: 'Play', words: ['play', 'abspielen', 'wiedergabe', 'resume', 'fortsetzen']},
    {action: 'Pause', words: ['pause', 'pausieren', 'anhalten']},
    {action: 'Stop', words: ['stop', 'stopp', 'stoppen']},
    {action: 'Next', words: ['next', 'skip', 'weiter', 'nächster', 'nächstes', 'naechster', 'vor', 'next track', 'nächster titel']},
    {action: 'Previous', words: ['previous', 'prev', 'back', 'zurück', 'zurueck', 'vorheriger', 'vorheriges', 'letzter titel']},
    {action: 'Status', words: ['media', 'medien', 'music', 'musik', 'player', 'song', 'now playing', 'was läuft', 'track', 'titel']},
];

/** @returns {string|null} the MPRIS action for a query, or null */
export function parseMediaCommand(query) {
    const q = query.trim().toLowerCase().replace(/\s+/g, ' ');
    if (q.length < 3)
        return null;
    for (const c of COMMANDS) {
        if (c.words.includes(q))
            return c.action;
    }
    for (const c of COMMANDS) {
        if (c.words.some(w => w.startsWith(q)))
            return c.action;
    }
    return null;
}

const SPOTIFY_RE = /^(?:sp|spotify)\s+(.+)$/is;

/** "sp daft punk" → "daft punk", else null */
export function parseSpotifyQuery(query) {
    const m = SPOTIFY_RE.exec(query.trim());
    return m ? m[1].trim() : null;
}

export function spotifySearchUri(text) {
    return `spotify:search:${encodeURIComponent(text)}`;
}

export function spotifyWebUri(text) {
    return `https://open.spotify.com/search/${encodeURIComponent(text)}`;
}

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
    const rank = {Playing: 0, Paused: 1, Stopped: 2};
    return players.sort((a, b) => (rank[a.status] ?? 3) - (rank[b.status] ?? 3));
}

/** Calls an MPRIS player method (Play, Pause, PlayPause, Stop, Next, Previous). */
export function callPlayer(busName, action) {
    return Gio.DBus.session.call(busName, MPRIS_PATH, PLAYER_IFACE, action,
        null, null, Gio.DBusCallFlags.NONE, 2000, null);
}
