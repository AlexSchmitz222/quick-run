// SPDX-License-Identifier: GPL-2.0-or-later
//
// GNOME adapter: SPARQL queries against the real LocalSearch index.
// Run: gjs -m tests/gnome/files.js
import GLib from 'gi://GLib';
import System from 'system';
import {buildSparql, parseSparqlOutput, uriToPath}
    from '../../extension/core/fileQuery.js';

let fail = 0;
const check = (label, got, want) => {
    const g = JSON.stringify(got), w = JSON.stringify(want);
    if (g !== w) fail++;
    print(`${g === w ? 'ok  ' : 'FAIL'} ${label.padEnd(30)} → ${g}${g === w ? '' : `   (expected: ${w})`}`);
};

// against the real index
const tiny = GLib.find_program_in_path('tinysparql');
if (tiny) {
    // the repository folder itself must be in the index (LocalSearch covers ~)
    const repo = GLib.path_get_dirname(GLib.path_get_dirname(GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0])));
    const repoName = GLib.path_get_basename(repo);
    const [, out] = GLib.spawn_sync(null, [tiny, 'query', '--dbus-service', 'org.freedesktop.LocalSearch3',
        buildSparql(repoName, 'folders')], null, 0, null);
    const rows = parseSparqlOutput(new TextDecoder().decode(out));
    const files = parseSparqlOutput(new TextDecoder().decode(GLib.spawn_sync(null, [tiny, 'query', '--dbus-service',
        'org.freedesktop.LocalSearch3', buildSparql(repoName, 'files')], null, 0, null)[1]));
    check('Index: repo not among files', files.some(x => uriToPath(x.uri) === repo), false);
    // git repositories are not indexed (LocalSearch ignores folders containing .git);
    // files.js covers them with a shallow find. Check a plain indexed folder instead.
    const docs = GLib.path_get_dirname(repo);
    const docRows = parseSparqlOutput(new TextDecoder().decode(GLib.spawn_sync(null, [tiny, 'query', '--dbus-service',
        'org.freedesktop.LocalSearch3', buildSparql(GLib.path_get_basename(docs), 'folders')], null, 0, null)[1]));
    // What LocalSearch indexes depends on the machine: only reported, not checked.
    print(`info Index: plain folder listed → ${docRows.some(x => uriToPath(x.uri) === docs && x.isDir)}`);
    // Whether LocalSearch lists the repository folder itself depends on its version and
    // index state; files.js finds git repositories with its own shallow search either way.
    // So this is only reported, not checked.
    print(`info Index: git repo folder listed → ${rows.some(x => uriToPath(x.uri) === repo)}`);
}
else {
    print('skip: tinysparql not installed');
}
print(fail ? `\n${fail} failed` : '\nOK');
System.exit(fail ? 1 : 0);
