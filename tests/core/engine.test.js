// SPDX-License-Identifier: GPL-2.0-or-later
//
// The whole engine under node with a fake platform adapter: proves that the core
// needs no desktop, and checks routing, actions and the adapter contract.

import {test} from 'node:test';
import assert from 'node:assert/strict';

import {Engine} from '../../quickrun@alexschmitz222.github.io/core/engine.js';
import {missingMembers} from '../../quickrun@alexschmitz222.github.io/core/platform.js';
import {EmojiIndex, mergeEmojiItems} from '../../quickrun@alexschmitz222.github.io/core/emoji.js';
import {setTranslator} from '../../quickrun@alexschmitz222.github.io/core/i18n.js';
import {fakePlatform} from './fakePlatform.js';

setTranslator(); // English source strings

const APPS = [
    {id: 'org.gnome.Settings.desktop', name: 'Settings', terms: ['settings', 'einstellungen', 'preferences']},
    {id: 'org.gnome.Calculator.desktop', name: 'Calculator', terms: ['calculator', 'taschenrechner', 'rechner']},
];

const EMOJI = new EmojiIndex(mergeEmojiItems({
    en: [{emoji: '🔥', description: 'fire', annotations: ['flame']}, {emoji: '👍', description: 'thumbs up', annotations: ['+1']}],
    de: [{emoji: '🔥', description: 'Feuer', annotations: ['Flamme']}, {emoji: '👍', description: 'Daumen hoch', annotations: []}],
}));

const titles = rows => rows.map(r => r.title);

test('fake adapter fulfils the platform contract', () => {
    assert.deepEqual(missingMembers(fakePlatform()), []);
    assert.ok(missingMembers({}).includes('settings.get'));
});

test('help lists every enabled feature', () => {
    const all = new Engine(fakePlatform()).query('hilfe', 'popup');
    assert.equal(all.length, 15);
    assert.ok(all.every(r => typeof r.fill === 'string'));
    const noMedia = new Engine(fakePlatform({settings: {'enable-media': false}})).query('??', 'popup');
    assert.equal(noMedia.length, 13);
    assert.deepEqual(new Engine(fakePlatform()).query('?', 'popup'), []); // web prefix without text
});

test('calculator result copies via the adapter', () => {
    const p = fakePlatform();
    const [r] = new Engine(p).query('2+2', 'popup');
    assert.equal(r.title, '= 4');
    r.activate();
    assert.deepEqual(p.calls, [['copy', '4']]);
});

test('system commands in English and German call platform.system', () => {
    const p = fakePlatform();
    const engine = new Engine(p);
    for (const q of ['shutdown', 'ausschalten']) {
        const r = engine.query(q, 'popup').find(x => x.id === 'sys:poweroff');
        assert.ok(r, q);
        r.activate();
    }
    assert.deepEqual(p.calls, [['system', 'powerOff'], ['system', 'powerOff']]);
});

test('apps: bilingual rows in the popup, ids for the GNOME app grid', () => {
    const p = fakePlatform({apps: APPS});
    const engine = new Engine(p);
    const popup = engine.query('einstellungen', 'popup').filter(r => r.section === 'apps');
    assert.deepEqual(titles(popup), ['Settings']);
    popup[0].activate();
    assert.deepEqual(p.calls, [['launch', 'org.gnome.Settings.desktop']]);
    // merged into the desktop's app grid → not listed again in the search
    assert.equal(engine.query('rechner', 'search').filter(r => r.section === 'apps').length, 0);
    assert.deepEqual(engine.appIds('rechner'), ['org.gnome.Calculator.desktop']);
});

test('literal search: no calculation, exact-phrase web search', () => {
    const p = fakePlatform();
    const rows = new Engine(p).query('"2+2"', 'popup');
    assert.ok(!rows.some(r => r.id.startsWith('calc')));
    const web = rows.find(r => r.id.startsWith('web:'));
    web.activate();
    assert.deepEqual(p.calls, [['open', 'https://duckduckgo.com/?q=%222%2B2%22']]);
});

test('shell command opens a terminal found on PATH', () => {
    const p = fakePlatform({programs: ['kgx']});
    const [term] = new Engine(p).query('> htop', 'popup');
    term.activate();
    const [[name, argv]] = p.calls;
    assert.equal(name, 'spawn');
    assert.deepEqual(argv.slice(0, 4), ['kgx', '--', 'bash', '-c']);
    assert.match(argv[4], /^htop; /);
});

test('web search shows the host of the configured engine', () => {
    const p = fakePlatform({settings: {'web-search-url': 'https://www.google.com/search?q=%s'}});
    const [r] = new Engine(p).query('? gnome', 'popup');
    assert.equal(r.subtitle, 'google.com');
});

test('emoji: search, copy or paste, recently used', async () => {
    const p = fakePlatform({emojiIndex: EMOJI});
    const engine = new Engine(p);
    const [fire] = engine.query(':feuer', 'popup');
    assert.equal(fire.emoji, '🔥');
    fire.activate();
    assert.deepEqual(p.calls, [['settings.set', 'emoji-recent', ['🔥']], ['copy', '🔥']]);
    assert.deepEqual(engine.query(':', 'popup').map(r => r.emoji), ['🔥']);

    const p2 = fakePlatform({emojiIndex: EMOJI, settings: {'emoji-paste': true}});
    new Engine(p2).query(':thumbs_up', 'popup')[0].activate();
    assert.deepEqual(p2.calls.at(-1), ['paste', '👍']);

    // index not loaded yet: results come asynchronously
    const lazy = fakePlatform();
    lazy.emoji.current = () => null;
    lazy.emoji.ready = async () => EMOJI;
    const engine3 = new Engine(lazy);
    assert.deepEqual(engine3.query(':fire', 'popup'), []);
    assert.equal((await engine3.queryAsync(':fire', 'popup', null))[0].emoji, '🔥');
});

test('media commands call the player through the adapter', async () => {
    const players = [{busName: 'org.mpris.MediaPlayer2.spotify', identity: 'Spotify', status: 'Playing',
        title: 'Around the World', artist: 'Daft Punk', artUrl: ''}];
    const p = fakePlatform({players});
    const engine = new Engine(p);
    const [next] = await engine.queryAsync('weiter', 'popup', null);
    assert.equal(next.title, 'Next track  ·  Spotify');
    await next.activate();
    assert.deepEqual(p.calls.filter(c => c[0] === 'media'), [['media', 'org.mpris.MediaPlayer2.spotify', 'Next']]);
    const status = await engine.queryAsync('musik', 'popup', null);
    assert.equal(status[0].title, '▶  Around the World – Daft Punk');
    assert.deepEqual(await new Engine(fakePlatform()).queryAsync('weiter', 'popup', null), []); // no player
});

test('spotify search uses the app if a handler exists, else the web player', () => {
    const app = fakePlatform({uriSchemes: ['spotify']});
    new Engine(app).query('sp daft punk', 'popup')[0].activate();
    assert.deepEqual(app.calls, [['open', 'spotify:search:daft%20punk']]);
    const web = fakePlatform();
    new Engine(web).query('spotify lofi', 'popup')[0].activate();
    assert.deepEqual(web.calls, [['open', 'https://open.spotify.com/search/lofi']]);
});

test('files: index + shallow scan merged, noise filtered, actions via adapter', async () => {
    const p = fakePlatform({
        indexRows: [
            {path: '/home/u/Documents/rechnung-2026.pdf', isDir: false, mtime: 0},
            {path: '/home/u/.cache/rechnung.tmp', isDir: false, mtime: 0},
        ],
        findRows: [{path: '/home/u/Documents/rechnungen', isDir: true, mtime: 0}],
    });
    const rows = await new Engine(p).queryAsync('suche rechnung', 'popup', null);
    assert.deepEqual(titles(rows).sort(), ['rechnung-2026.pdf', 'rechnungen']);
    assert.ok(rows.every(r => r.section === 'files'));
    rows[0].activate();
    rows[0].activateAlt();
    assert.deepEqual(p.calls.filter(c => c[0] !== 'find').map(c => c[0]), ['open-file', 'show-in-folder']);
});

test('path browsing lists a directory with completion', async () => {
    const p = fakePlatform({dirs: {'/home/u/': [
        {name: 'Documents', isDir: true, hidden: false},
        {name: 'Downloads', isDir: true, hidden: false},
        {name: '.config', isDir: true, hidden: true},
    ]}});
    const rows = await new Engine(p).queryAsync('~/Doc', 'popup', null);
    assert.deepEqual(rows.map(r => r.completion), ['~/Documents/']);
    const all = await new Engine(p).queryAsync('~/', 'popup', null);
    assert.ok(!titles(all).includes('.config'));
});

test('searchAll runs once per query for all search sections', async () => {
    // with an index, one search = one shallow folder scan
    const p = fakePlatform({indexRows: [{path: '/home/u/notes.txt', isDir: false, mtime: 0}]});
    const engine = new Engine(p);
    const [a, b] = await Promise.all([engine.searchAll('notes', null), engine.searchAll('notes', null)]);
    assert.equal(a, b);
    assert.equal(p.calls.filter(c => c[0] === 'find').length, 1);
});
