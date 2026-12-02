// SPDX-License-Identifier: GPL-2.0-or-later
//
// Minimal MPRIS player for tests: gjs -m tests/fake-mpris-player.js <name> <log-file>
// Registers org.mpris.MediaPlayer2.<name>, pretends to play a track and appends
// every method call (Play, Pause, Next, …) to <log-file>.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const [name = 'fakeplayer', logFile = '/dev/null'] = ARGV;
const XML = `<node>
  <interface name="org.mpris.MediaPlayer2">
    <property name="Identity" type="s" access="read"/>
    <property name="DesktopEntry" type="s" access="read"/>
  </interface>
  <interface name="org.mpris.MediaPlayer2.Player">
    <method name="Play"/><method name="Pause"/><method name="PlayPause"/>
    <method name="Stop"/><method name="Next"/><method name="Previous"/>
    <property name="PlaybackStatus" type="s" access="read"/>
    <property name="Metadata" type="a{sv}" access="read"/>
    <property name="CanGoNext" type="b" access="read"/>
    <property name="CanGoPrevious" type="b" access="read"/>
  </interface>
</node>`;

let status = 'Playing';
const calls = [];
const log = m => {
    calls.push(m);
    GLib.file_set_contents(logFile, calls.join('\n'));
};
const impl = {
    Identity: 'Fake Spotify',
    DesktopEntry: 'spotify',
    get PlaybackStatus() {
        return status;
    },
    get Metadata() {
        return {
            'xesam:title': new GLib.Variant('s', 'Around the World'),
            'xesam:artist': new GLib.Variant('as', ['Daft Punk']),
        };
    },
    CanGoNext: true,
    CanGoPrevious: true,
    Play() { status = 'Playing'; log('Play'); },
    Pause() { status = 'Paused'; log('Pause'); },
    PlayPause() { status = status === 'Playing' ? 'Paused' : 'Playing'; log('PlayPause'); },
    Stop() { status = 'Stopped'; log('Stop'); },
    Next() { log('Next'); },
    Previous() { log('Previous'); },
};
const node = Gio.DBusNodeInfo.new_for_xml(XML);
const exported = [];
for (const iface of node.interfaces) {
    const obj = Gio.DBusExportedObject.wrapJSObject(iface, impl);
    obj.export(Gio.DBus.session, '/org/mpris/MediaPlayer2');
    exported.push(obj);
}
Gio.bus_own_name(Gio.BusType.SESSION, `org.mpris.MediaPlayer2.${name}`, 0, null, null, null);
new GLib.MainLoop(null, false).run();
