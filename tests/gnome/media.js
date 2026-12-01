// SPDX-License-Identifier: GPL-2.0-or-later
//
// GNOME adapter: MPRIS over D-Bus with a fake player.
// Run: dbus-run-session -- gjs -m tests/gnome/media.js
// (own session bus, so real players are not touched; starts tests/gnome/fake-mpris-player.js)

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {parseMediaCommand, parseSpotifyQuery, spotifySearchUri}
    from '../../quickrun@alexschmitz222.github.io/core/media.js';
import {callPlayer, listPlayers} from '../../quickrun@alexschmitz222.github.io/gnome/mpris.js';

let fail = 0;
const check = (label, got, want) => {
    const g = JSON.stringify(got), w = JSON.stringify(want);
    if (g !== w) fail++;
    print(`${g === w ? 'ok  ' : 'FAIL'} ${label.padEnd(30)} → ${g}${g === w ? '' : `   (erwartet: ${w})`}`);
};

check('next', parseMediaCommand('next'), 'Next');
check('weiter', parseMediaCommand('weiter'), 'Next');
check('zurück', parseMediaCommand('zurück'), 'Previous');
check('pau (Präfix)', parseMediaCommand('pau'), 'Pause');
check('play', parseMediaCommand('Play'), 'Play');
check('abspielen', parseMediaCommand('abspielen'), 'Play');
check('musik', parseMediaCommand('musik'), 'Status');
check('pl (zu kurz)', parseMediaCommand('pl'), null);
check('firefox', parseMediaCommand('firefox'), null);
check('backup (kein Präfix)', parseMediaCommand('backup'), null);
check('sp daft punk', parseSpotifyQuery('sp daft punk'), 'daft punk');
check('spotify lofi', parseSpotifyQuery('Spotify lofi beats'), 'lofi beats');
check('spam (kein sp)', parseSpotifyQuery('spam'), null);
check('URI', spotifySearchUri('daft punk'), 'spotify:search:daft%20punk');

const dir = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
const logFile = GLib.build_filenamev([GLib.get_tmp_dir(), `qr-mpris-${GLib.get_monotonic_time()}.log`]);
const proc = Gio.Subprocess.new(['gjs', '-m', `${dir}/fake-mpris-player.js`, 'spotify', logFile], 0);
const loop = new GLib.MainLoop(null, false);
const sleep = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => { r(); return GLib.SOURCE_REMOVE; }));
(async () => {
    try {
        let players = [];
        for (let i = 0; i < 50 && players.length === 0; i++) {
            await sleep(100);
            players = await listPlayers();
        }
        const p = players[0];
        check('Player gefunden', players.length, 1);
        check('Identity', p?.identity, 'Fake Spotify');
        check('Titel/Interpret', `${p?.title} – ${p?.artist}`, 'Around the World – Daft Punk');
        check('Status', p?.status, 'Playing');
        await callPlayer(p.busName, 'Next');
        await callPlayer(p.busName, 'PlayPause');
        const after = (await listPlayers())[0];
        check('Status nach PlayPause', after.status, 'Paused');
        const [, bytes] = GLib.file_get_contents(logFile);
        check('Aufrufe beim Player', new TextDecoder().decode(bytes).split('\n'), ['Next', 'PlayPause']);
    } catch (e) {
        fail++;
        print(`FAIL ${e}\n${e.stack}`);
    } finally {
        proc.force_exit();
        GLib.unlink(logFile);
        print(fail ? `\n${fail} Fehler` : '\nAlles ok');
        loop.quit();
    }
})();
loop.run();
