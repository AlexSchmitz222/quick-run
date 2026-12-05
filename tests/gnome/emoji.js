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
check('data present', idx.size > 3000, true);
print(`     (loaded in ${Date.now() - t0} ms)`);
const top = (q, n = 1) => idx.search(q).slice(0, n).map(h => h.emoji).join('');
const has = (q, e) => idx.search(q).some(h => h.emoji === e);
check(':thumbs up', top('thumbs up'), '👍');
check(':thumbs_up (Slack style)', top('thumbs_up'), '👍');
check(':daumen', has('daumen', '👍'), true);
check(':heart', has('heart', '❤️') || has('heart', '❤'), true);
check(':herz', has('herz', '❤️') || has('herz', '❤'), true);
check(':party / :party popper', top('party popper'), '🎉');
check(':feuer', top('feuer'), '🔥');
check(':fire', top('fire'), '🔥');
check(':grinsen', has('grinsen', '😀'), true);
check(':smile', has('smile', '😄') || has('smile', '😃'), true);
check('no skin tones by default', idx.search('thumbs up').some(h => /[\u{1F3FB}-\u{1F3FF}]/u.test(h.emoji)), false);
check('skin tones with "skin"', idx.search('thumbs up skin').some(h => /[\u{1F3FB}-\u{1F3FF}]/u.test(h.emoji)), true);
check('names in both languages', JSON.stringify(idx.lookup('👍')?.names), JSON.stringify({en: 'thumbs up', de: 'Daumen hoch'}));
check('no text duplicates', idx.search('herz').filter(h => ['♥', '♥️'].includes(h.emoji)).length, 1);
check('keeps the colour form', idx.search('red heart')[0]?.emoji, '❤️');
check('empty', idx.search('').length, 0);
check('nonsense', idx.search('qqqxxz').length, 0);
print(fail ? `\n${fail} failed` : '\nOK');
System.exit(fail ? 1 : 0);
