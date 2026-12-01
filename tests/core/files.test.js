// SPDX-License-Identifier: GPL-2.0-or-later
//
// File query parsing, SPARQL building/parsing, ranking and .mo lookups (node --test).

import {test} from 'node:test';

import {MoFile} from '../../quickrun@alexschmitz222.github.io/core/moLookup.js';
import {buildSparql, parseFileQuery, parseSparqlOutput, isNoise, rankScore, splitPath, uriToPath, displayPath}
    from '../../quickrun@alexschmitz222.github.io/core/fileQuery.js';
import {checker, readBytes} from './helpers.js';

test('file queries', () => {
    const {check, done} = checker();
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
    done();
});

// German app names from Ubuntu language packs (.desktop files carry none)
const LANGPACK = ['/usr/share/locale-langpack/de/LC_MESSAGES/gnome-control-center-2.0.mo',
    '/usr/share/locale/de/LC_MESSAGES/gnome-control-center-2.0.mo'].map(readBytes).find(Boolean);

test('.mo lookup in a real language pack', {skip: !LANGPACK && 'no German language pack installed'}, () => {
    const {check, done} = checker();
    const cat = new MoFile(LANGPACK);
    check('Settings → Einstellungen', cat.lookup('Settings'), 'Einstellungen');
    check('unknown → null', cat.lookup('zzz-not-there'), null);
    check('empty → null', cat.lookup(''), null);
    done();
});
