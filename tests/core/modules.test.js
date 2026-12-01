// SPDX-License-Identifier: GPL-2.0-or-later
//
// Bilingual app terms and ranking, media commands, emoji index (node --test).

import {test} from 'node:test';

import {appTerms, literalApps, rankApps} from '../../quickrun@alexschmitz222.github.io/core/apps.js';
import {parseMediaCommand, parseSpotifyQuery, sortPlayers, spotifySearchUri}
    from '../../quickrun@alexschmitz222.github.io/core/media.js';
import {EmojiIndex, mergeEmojiItems} from '../../quickrun@alexschmitz222.github.io/core/emoji.js';
import {checker} from './helpers.js';

test('app terms from .desktop fields and language-pack catalogs', () => {
    const {check, done} = checker();
    const desktop = {'Name': 'Settings', 'Keywords': 'Preferences;Settings;', 'Name[fr]': 'Paramètres'};
    const catalog = {lookup: s => ({'Settings': 'Einstellungen', 'Preferences;Settings;': 'Einstellungen;Optionen;'})[s] ?? null};
    const terms = appTerms({names: ['Settings'], field: k => desktop[k] ?? null, catalogs: [catalog],
        executable: '/usr/bin/gnome-control-center'});
    check('terms', terms.sort(), ['einstellungen', 'gnome-control-center', 'optionen', 'preferences', 'settings']);
    const inline = appTerms({names: ['Files'], field: k => ({'Name[de]': 'Dateien'})[k] ?? null});
    check('inline Name[de]', inline.sort(), ['dateien', 'files']);
    done();
});

test('app ranking', () => {
    const {check, done} = checker();
    const entries = [
        {id: 'calc', terms: ['calculator', 'taschenrechner']},
        {id: 'settings', terms: ['settings', 'einstellungen']},
        {id: 'term', terms: ['terminal', 'shell']},
    ];
    check('prefix', rankApps('einst', entries), ['settings']);
    check('word inside (substring)', rankApps('rechner', entries), ['calc']);
    check('native first', rankApps('t', entries, ['term']), ['term', 'calc', 'settings']);
    check('empty', rankApps('  ', entries), []);
    check('literal', literalApps('rech', entries), ['calc']);
    done();
});

test('media commands and Spotify', () => {
    const {check, done} = checker();
    check('next', parseMediaCommand('next'), 'Next');
    check('weiter', parseMediaCommand('weiter'), 'Next');
    check('zurück', parseMediaCommand('zurück'), 'Previous');
    check('pau', parseMediaCommand('pau'), 'Pause');
    check('Play', parseMediaCommand('Play'), 'Play');
    check('musik', parseMediaCommand('musik'), 'Status');
    check('pl (too short)', parseMediaCommand('pl'), null);
    check('backup', parseMediaCommand('backup'), null);
    check('sp daft punk', parseSpotifyQuery('sp daft punk'), 'daft punk');
    check('spam', parseSpotifyQuery('spam'), null);
    check('uri', spotifySearchUri('daft punk'), 'spotify:search:daft%20punk');
    check('sort', sortPlayers([{status: 'Stopped'}, {status: 'Playing'}, {status: 'Paused'}]).map(p => p.status),
        ['Playing', 'Paused', 'Stopped']);
    done();
});

test('emoji index: merging languages and presentation variants', () => {
    const {check, done} = checker();
    const index = new EmojiIndex(mergeEmojiItems({
        en: [
            {emoji: '♥', description: 'heart suit', annotations: ['card']},
            {emoji: '♥️', description: 'heart suit', annotations: ['card']},
            {emoji: '🔥', description: 'fire', annotations: ['flame']},
            {emoji: '🚒', description: 'fire engine', annotations: ['fire', 'truck']},
            {emoji: '👍🏽', description: 'thumbs up: medium skin tone', annotations: []},
        ],
        de: [{emoji: '🔥', description: 'Feuer', annotations: []}],
    }));
    check('size (♥ merged)', index.size, 4);
    check('color form kept', index.search('heart').map(h => h.emoji), ['♥️']);
    check('name beats keyword', index.search('fire')[0].emoji, '🔥');
    check('German', index.search('feuer')[0].emoji, '🔥');
    check('names', index.lookup('🔥').names, {en: 'fire', de: 'Feuer'});
    check('no skin tones by default', index.search('thumbs').length, 0);
    check('skin tones on request', index.search('thumbs skin').length, 1);
    done();
});
