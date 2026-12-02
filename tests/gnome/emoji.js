// SPDX-License-Identifier: GPL-2.0-or-later
//
// GNOME adapter: emoji names from the ibus dictionaries + search over them.
// Run: gjs -m tests/gnome/emoji.js   (needs /usr/share/ibus/dicts/emoji-{en,de}.dict)
import {EmojiIndex} from '../../extension/core/emoji.js';
import System from 'system';
import {buildEntries} from '../../extension/gnome/emojiDict.js';

let fail = 0;
const check = (label, got, want) => {
    const ok = got === want;
    if (!ok) fail++;
    print(`${ok ? 'ok  ' : 'FAIL'} ${label.padEnd(26)} → ${got}${ok ? '' : `   (expected: ${want})`}`);
};
const t0 = Date.now();
const idx = new EmojiIndex(buildEntries());
check('Daten vorhanden', idx.size > 3000, true);
print(`     (geladen in ${Date.now() - t0} ms)`);
const top = (q, n = 1) => idx.search(q).slice(0, n).map(h => h.emoji).join('');
const has = (q, e) => idx.search(q).some(h => h.emoji === e);
check(':thumbs up', top('thumbs up'), '👍');
check(':thumbs_up (Slack-Stil)', top('thumbs_up'), '👍');
check(':daumen', has('daumen', '👍'), true);
check(':heart', has('heart', '❤️') || has('heart', '❤'), true);
check(':herz', has('herz', '❤️') || has('herz', '❤'), true);
check(':party / :party popper', top('party popper'), '🎉');
check(':feuer', top('feuer'), '🔥');
check(':fire', top('fire'), '🔥');
check(':grinsen', has('grinsen', '😀'), true);
check(':smile', has('smile', '😄') || has('smile', '😃'), true);
check('keine Hauttöne standard', idx.search('thumbs up').some(h => /[\u{1F3FB}-\u{1F3FF}]/u.test(h.emoji)), false);
check('Hauttöne mit "skin"', idx.search('thumbs up skin').some(h => /[\u{1F3FB}-\u{1F3FF}]/u.test(h.emoji)), true);
check('Namen zweisprachig', JSON.stringify(idx.lookup('👍')?.names), JSON.stringify({en: 'thumbs up', de: 'Daumen hoch'}));
check('keine Text-Duplikate', idx.search('herz').filter(h => ['♥', '♥️'].includes(h.emoji)).length, 1);
check('Farbform behalten', idx.search('red heart')[0]?.emoji, '❤️');
check('leer', idx.search('').length, 0);
check('Unsinn', idx.search('qqqxxz').length, 0);
print(fail ? `\n${fail} failed` : '\nOK');
System.exit(fail ? 1 : 0);
