// SPDX-License-Identifier: GPL-2.0-or-later
//
// Media commands (MPRIS actions in English and German) and Spotify search URIs.
// Talking to the players is the adapter's job (platform.media, e.g. gnome/mpris.js);
// a player is described as
//   {busName, identity, desktopEntry, status: 'Playing'|'Paused'|'Stopped',
//    title, artist, album, artUrl, canNext, canPrevious, canPlay, canPause}
//
// Pure ES module (no gi:// imports): runs under GJS and node.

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

/** Sorts players: playing first, then paused, then stopped. */
export function sortPlayers(players) {
    const rank = {Playing: 0, Paused: 1, Stopped: 2};
    return [...players].sort((a, b) => (rank[a.status] ?? 3) - (rank[b.status] ?? 3));
}
