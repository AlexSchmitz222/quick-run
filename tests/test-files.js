// SPDX-License-Identifier: GPL-2.0-or-later
//
// Run: gjs -m tests/test-files.js   (uses the real LocalSearch index if available)
import GLib from 'gi://GLib';
import {MoFile} from '../quickrun@alexschmitz222.github.io/lib/moLookup.js';
import {buildSparql, parseFileQuery, parseSparqlOutput, isNoise, rankScore, splitPath, uriToPath, displayPath}
    from '../quickrun@alexschmitz222.github.io/lib/fileQuery.js';

let fail = 0;
const check = (label, got, want) => {
    const g = JSON.stringify(got), w = JSON.stringify(want);
    if (g !== w) fail++;
    print(`${g === w ? 'ok  ' : 'FAIL'} ${label.padEnd(30)} → ${g}${g === w ? '' : `   (erwartet: ${w})`}`);
};
const H = '/home/u';

check('~/Doc', parseFileQuery('~/Doc'), {mode: 'path', path: '~/Doc'});
check('/usr/sh', parseFileQuery('/usr/sh'), {mode: 'path', path: '/usr/sh'});
check('datei rechnung', parseFileQuery('datei rechnung'), {mode: 'index', kind: 'files', text: 'rechnung', explicit: true});
check('file invoice', parseFileQuery('file invoice')?.kind, 'files');
check('ordner proj', parseFileQuery('ordner proj')?.kind, 'folders');
check('folder "new pro"', parseFileQuery('folder "new pro"')?.text, 'new pro');
check('suche x', parseFileQuery('suche bericht')?.kind, 'any');
check('nur "datei" ist kein Modus', parseFileQuery('dateien'), null);
check('2+3 ist kein Modus', parseFileQuery('2+3'), null);
check('splitPath ~/Doc', splitPath('~/Doc', H), {dir: '/home/u/', partial: 'Doc'});
check('splitPath ~', splitPath('~', H), {dir: '/home/u/', partial: ''});
check('splitPath /', splitPath('/', H), {dir: '/', partial: ''});
check('splitPath /usr/share/', splitPath('/usr/share/', H), {dir: '/usr/share/', partial: ''});
check('uriToPath', uriToPath('file:///home/u/new%20project'), '/home/u/new project');
check('displayPath', displayPath('/home/u/a/b', H), '~/a/b');
check('noise .cache', isNoise('/home/u/.cache/x', H), true);
check('noise snap', isNoise('/home/u/snap/firefox/x', H), true);
check('noise node_modules', isNoise('/home/u/p/node_modules/a/b', H), true);
check('kein noise', isNoise('/home/u/Documents/a.pdf', H), false);
check('sparql escapes', buildSparql('a"b', 'any').includes('CONTAINS(LCASE(?name), "a\\"b")'), true);
check('sparql folders', buildSparql('x', 'folders').includes('FILTER EXISTS { ?ie nie:isStoredAs ?f ; a nfo:Folder }'), true);
const r = (p, m = 0) => rankScore({path: p, mtime: m}, 'proj', Date.parse('2026-11-29'));
check('rank prefix > substring', r('/h/projects') > r('/h/myproj'), true);
check('rank flacher > tiefer', r('/h/project') > r('/h/a/b/c/d/project'), true);
check('parse output', parseSparqlOutput('Results:\n  file:///h/a%20b, true, 2026-01-01T00:00:00Z\n  file:///h/c.txt, false, (null)\n'),
    [{uri: 'file:///h/a%20b', isDir: true, mtime: Date.parse('2026-01-01T00:00:00Z')}, {uri: 'file:///h/c.txt', isDir: false, mtime: 0}]);

// against the real index
const tiny = GLib.find_program_in_path('tinysparql');
if (tiny) {
    // the repository folder itself must be in the index (LocalSearch covers ~)
    const repo = GLib.path_get_dirname(GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]));
    const repoName = GLib.path_get_basename(repo);
    const [, out] = GLib.spawn_sync(null, [tiny, 'query', '--dbus-service', 'org.freedesktop.LocalSearch3',
        buildSparql(repoName, 'folders')], null, 0, null);
    const rows = parseSparqlOutput(new TextDecoder().decode(out));
    const files = parseSparqlOutput(new TextDecoder().decode(GLib.spawn_sync(null, [tiny, 'query', '--dbus-service',
        'org.freedesktop.LocalSearch3', buildSparql(repoName, 'files')], null, 0, null)[1]));
    check('Index: Repo nicht unter Dateien', files.some(x => uriToPath(x.uri) === repo), false);
    // git repositories are not indexed (LocalSearch ignores folders containing .git);
    // files.js covers them with a shallow find. Check a plain indexed folder instead.
    const docs = GLib.path_get_dirname(repo);
    const docRows = parseSparqlOutput(new TextDecoder().decode(GLib.spawn_sync(null, [tiny, 'query', '--dbus-service',
        'org.freedesktop.LocalSearch3', buildSparql(GLib.path_get_basename(docs), 'folders')], null, 0, null)[1]));
    check('Index: Ordner gefunden', docRows.some(x => uriToPath(x.uri) === docs && x.isDir), true);
    check('Index: Git-Repo ignoriert (erwartet)', rows.some(x => uriToPath(x.uri) === repo), false);
}
// German app names from Ubuntu language packs (.desktop files carry none)
const mo = ['/usr/share/locale-langpack/de/LC_MESSAGES/gnome-control-center-2.0.mo',
    '/usr/share/locale/de/LC_MESSAGES/gnome-control-center-2.0.mo'].find(p => GLib.file_test(p, GLib.FileTest.EXISTS));
if (mo) {
    const cat = new MoFile(GLib.file_get_contents(mo)[1]);
    check('mo: Settings → Einstellungen', cat.lookup('Settings'), 'Einstellungen');
    check('mo: unbekannt → null', cat.lookup('zzz-not-there'), null);
    check('mo: leer → null', cat.lookup(''), null);
}
print(fail ? `\n${fail} Fehler` : '\nAlles ok');
