// SPDX-License-Identifier: GPL-2.0-or-later
//
// Calculator, equations, units, Base64 and translations (node --test).

import assert from 'node:assert/strict';
import {test} from 'node:test';
import {join} from 'node:path';

import {calculate, CalcError, convertBase} from '../extension/core/calc.js';
import {convertUnits} from '../extension/core/units.js';
import {base64Query, encodeBase64, decodeBase64} from '../extension/core/codec.js';
import {setTranslator, catalogTranslator, parseMo} from '../extension/core/i18n.js';
import {EXT, checker, readBytes} from './helpers.mjs';

const MO = join(EXT, 'locale', 'de', 'LC_MESSAGES', 'quick-run@alexschmitz222.github.io.mo');

const c = s => { try { return calculate(s)?.text ?? null; } catch (e) { return 'ERR: ' + e.message; } };
const u = s => convertUnits(s)?.text ?? null;

test('German (compiled catalog)', {skip: !readBytes(MO) && 'run tools/build.sh first'}, () => {
    const [deGettext] = catalogTranslator(parseMo(readBytes(MO)));
    setTranslator(deGettext, undefined, 'de');
    const {check, done} = checker();
    check('2+3*4', c('2+3*4'), '14');
    check('2^10', c('2^10'), '1024');
    check('-2^2', c('-2^2'), '-4');
    check('(1+2)(3+4)', c('(1+2)(3+4)'), '21');
    check('2pi', c('2pi'), '6.28318530718');
    check('sqrt(2)', c('sqrt(2)'), '1.41421356237');
    check('sin(30°)', c('sin(30°)'), '0.5');
    check('sin(pi/2)', c('sin(pi/2)'), '1');
    check('3,5*2', c('3,5*2'), '7');
    check('max(1,5)', c('max(1,5)'), '5');
    check('5!', c('5!'), '120');
    check('200+15%', c('200+15%'), '230');
    check('15% * 80', c('15% * 80'), '12');
    check('log(100)', c('log(100)'), '2');
    check('ln e', c('ln e'), '1');
    check('10 mod 3', c('10 mod 3'), '1');
    check('0xff + 1', c('0xff + 1'), '256');
    check('1/3', c('1/3'), '0.333333333333');
    check('0.1+0.2', c('0.1+0.2'), '0.3');
    check('42 (kein Ergebnis)', c('42'), null);
    check('firefox (kein Ergebnis)', c('firefox'), null);
    check('2x+3=11', c('2x+3=11'), 'x = 4');
    check('x^2=4', c('x^2=4'), 'x = -2;  x = 2');
    check('x^2-2x+1=0', c('x^2-2x+1=0'), 'x = 1');
    check('x^2=-1', c('x^2=-1'), 'Keine reelle Lösung');
    check('3y-7=2y+5', c('3y-7=2y+5'), 'y = 12');
    check('2^x=1024', c('2^x=1024'), 'x = 10');
    check('x^3-6x^2+11x-6=0', c('x^3-6x^2+11x-6=0'), 'x = 1;  x = 2;  x = 3');
    check('1/x=0', c('1/x=0'), 'Keine reelle Lösung');
    check('2(x+1)=2x+2', c('2(x+1)=2x+2'), 'Für alle x erfüllt');
    check('1,5x=3', c('1,5x=3'), 'x = 2');
    check('x+y=3', c('x+y=3'), 'ERR: Mehrere Unbekannte (x, y)');
    check('255 in hex', convertBase('255 in hex'), '0xFF');
    check('0b1010 in dec', convertBase('0b1010 in dec'), '10');
    check('5 km in mi', u('5 km in mi'), '3.10685596119 mi');
    check('100 °F in °C', u('100 °F in °C'), '37.7777777778 °C');
    check('0 C in F', u('0 C in F'), '32 °F');
    check('3,5 GiB in MB', u('3,5 GiB in MB'), '3758,096384 MB');
    check('100 km/h in mph', u('100 km/h in mph'), '62.1371192237 mph');
    check('1 kWh in kcal', u('1 kWh in kcal'), '860.420650096 kcal');
    check('8 Mbit in MB', u('8 Mbit in MB'), '1 MB');
    check('90 grad in rad', u('90 grad in rad'), '1.57079632679 rad');
    check('5 km in kg (falsch)', u('5 km in kg'), null);
    check('2 Stunden in min', u('2 Stunden in min'), '120 min');

    check('1 kilogram in pfund', u('1 kilogram in pfund'), '2 pfund');
    check('3 meters to cm', u('3 meters to cm'), '300 cm');
    check('Detail übersetzt', convertUnits('5 km in m').detail, '5 km = 5000 m  ·  Länge');
    setTranslator();
    done();
});

test('two numbers in a row are an error, not a product', () => {
    for (const q of ['1.000.000', '2 3', '2.000 + 1.000.000'])
        assert.throws(() => calculate(q), CalcError, q);
    assert.equal(calculate('3(4+1)').value, 15);
});

test('Base64', () => {
    const {check, done} = checker();
    const b = s => { const r = base64Query(s); return r ? JSON.stringify(r) : null; };
    check('encode hällo', encodeBase64('hällo'), 'aMOkbGxv');
    check('decode aMOkbGxv', decodeBase64('aMOkbGxv'), 'hällo');
    check('decode url-safe ohne =', decodeBase64('aGFsbG8gV2VsdD8_'), 'hallo Welt??'.slice(0, 11) + '?');
    check('decode binär → null', decodeBase64('/w=='), null);
    check('b64 "a b"', base64Query('b64 "a b"').encoded, 'YSBi');
    check('base64 encode text', base64Query('base64 encode Hallo Welt').encoded, 'SGFsbG8gV2VsdA==');
    check('b64d SGFsbG8=', base64Query('b64d SGFsbG8=').decoded, 'Hallo');
    check('base64 dekodieren', base64Query('base64 dekodieren SGFsbG8=').decoded, 'Hallo');
    check('auto SGFsbG8gV2VsdA==', base64Query('SGFsbG8gV2VsdA==')?.decoded, 'Hallo Welt');
    check('auto: Wort ist kein b64', b('firefoxx'), null);
    check('auto: Zahl ist kein b64', b('12345678'), null);
    check('b64d Müll', base64Query('b64d %%%').decoded, null);
    done();
});

test('English (source strings)', () => {
    setTranslator();
    const {check, done} = checker();
    check('x^2=-1 (en)', c('x^2=-1'), 'No real solution');
    check('2(x+1)=2x+2 (en)', c('2(x+1)=2x+2'), 'True for every x');
    check('x+y=3 (en)', c('x+y=3'), 'ERR: More than one unknown (x, y)');
    check('detail (en)', convertUnits('5 km in m').detail, '5 km = 5000 m  ·  Length');
    check('1 hour to minutes', u('1 hour to minutes'), '60 minutes');
    done();
});

test('function arguments', () => {
    assert.equal(calculate('sqrt(2,25)').value, 1.5);
    assert.equal(calculate('max(1,2,3)').value, 3);
    assert.equal(calculate('log(100,10)').value, 2);
    assert.throws(() => calculate('sqrt(2,3,4)'), CalcError);
});

test('units: thousands separators, ambiguous case', () => {
    assert.equal(convertUnits('1.000,5 kg in g').result, 1000500);
    assert.equal(convertUnits('1,000.5 m in km').result, 1.0005);
    assert.equal(convertUnits('1.000.000 g in kg').result, 1000);
    assert.equal(convertUnits('100 Mb in MB'), null);
    assert.equal(convertUnits('1 mJ in J'), null);
});
