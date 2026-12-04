// SPDX-License-Identifier: GPL-2.0-or-later
import assert from 'node:assert/strict';
import {test} from 'node:test';

import {popupText, quickRunActions} from '../extension/core/actions.js';

const settings = over => key => ({
    'enable-web': true, 'enable-shell': true, 'enable-emoji': true,
    'web-prefix': '?', 'shell-prefix': '>', 'emoji-prefix': ':', ...over,
})[key];

test('quickRunActions: popup always, the others only with their feature on', () => {
    assert.deepEqual(quickRunActions(settings()).map(([id, kind]) => `${kind} ${id}`),
        ['activate open-popup', 'activate web-search', 'activate run-command', 'activate emoji']);
    assert.deepEqual(quickRunActions(settings({'enable-shell': false, 'enable-emoji': false})).map(a => a[0]),
        ['open-popup', 'web-search']);
});

test('popupText types the prefix of the action', () => {
    assert.equal(popupText('open-popup', settings()), '');
    assert.equal(popupText('web-search', settings()), '? ');
    assert.equal(popupText('run-command', settings({'shell-prefix': '$'})), '$ ');
    assert.equal(popupText('emoji', settings({'emoji-prefix': ''})), '');
    assert.equal(popupText('web-search', settings({'enable-web': false})), null);
    assert.equal(popupText('nonsense', settings()), null);
});
