// SPDX-License-Identifier: GPL-2.0-or-later
//
// Unit conversion. Pure JS, testable with `gjs -m`.

import {formatNumber} from './calc.js';
import {_, N_} from './i18n.js';

// Each dimension maps unit aliases → factor to the base unit.
// Aliases are matched case-sensitively first, then case-insensitively.
const DIMENSIONS = {
    [N_('Length')]: {
        base: 'm',
        units: {
            nm: 1e-9, 'µm': 1e-6, um: 1e-6, mm: 1e-3, cm: 1e-2, dm: 0.1,
            m: 1, meter: 1, meters: 1, metre: 1, metres: 1, km: 1000, kilometer: 1000, kilometers: 1000,
            kilometre: 1000, kilometres: 1000, centimeter: 1e-2, zentimeter: 1e-2, millimeter: 1e-3,
            in: 0.0254, inch: 0.0254, zoll: 0.0254, '"': 0.0254,
            ft: 0.3048, feet: 0.3048, foot: 0.3048, 'fuß': 0.3048, "'": 0.3048,
            yd: 0.9144, yard: 0.9144, mi: 1609.344, mile: 1609.344, miles: 1609.344,
            meile: 1609.344, meilen: 1609.344, nmi: 1852, sm: 1852, seemeile: 1852,
            au: 1.495978707e11, ly: 9.4607304725808e15, lj: 9.4607304725808e15,
            lichtjahr: 9.4607304725808e15, pc: 3.085677581491367e16,
        },
    },
    [N_('Mass')]: {
        base: 'kg',
        units: {
            'µg': 1e-9, ug: 1e-9, mg: 1e-6, g: 1e-3, gramm: 1e-3, gram: 1e-3, grams: 1e-3, kg: 1, kilo: 1, kilogramm: 1, kilogram: 1, kilograms: 1,
            t: 1000, tonne: 1000, tonnen: 1000,
            lb: 0.45359237, lbs: 0.45359237, pound: 0.45359237, pfund: 0.5,
            oz: 0.028349523125, unze: 0.028349523125, st: 6.35029318, stone: 6.35029318,
        },
    },
    [N_('Time')]: {
        base: 's',
        units: {
            ns: 1e-9, 'µs': 1e-6, us: 1e-6, ms: 1e-3, s: 1, sek: 1, sec: 1, sekunde: 1, sekunden: 1, second: 1, seconds: 1,
            min: 60, minute: 60, minuten: 60, minutes: 60, h: 3600, std: 3600, stunde: 3600, stunden: 3600, hour: 3600, hours: 3600,
            d: 86400, tag: 86400, tage: 86400, day: 86400, days: 86400,
            woche: 604800, wochen: 604800, week: 604800, weeks: 604800, wk: 604800,
            monat: 2629800, monate: 2629800, month: 2629800, months: 2629800,
            jahr: 31557600, jahre: 31557600, year: 31557600, years: 31557600, yr: 31557600, a: 31557600,
        },
    },
    [N_('Volume')]: {
        base: 'l',
        units: {
            ml: 1e-3, cl: 1e-2, dl: 0.1, l: 1, liter: 1, liters: 1, litre: 1, litres: 1, hl: 100,
            'mm³': 1e-6, mm3: 1e-6, 'cm³': 1e-3, cm3: 1e-3, ccm: 1e-3, 'dm³': 1, dm3: 1, 'm³': 1000, m3: 1000,
            gal: 3.785411784, gallon: 3.785411784, gallone: 3.785411784, qt: 0.946352946,
            pt: 0.473176473, pint: 0.473176473, cup: 0.2365882365, tasse: 0.25,
            floz: 0.0295735295625, 'fl oz': 0.0295735295625, tbsp: 0.01478676478125, el: 0.015,
            tsp: 0.00492892159375, tl: 0.005,
        },
    },
    [N_('Area')]: {
        base: 'm²',
        units: {
            'mm²': 1e-6, mm2: 1e-6, 'cm²': 1e-4, cm2: 1e-4, 'dm²': 1e-2, dm2: 1e-2,
            'm²': 1, m2: 1, qm: 1, 'km²': 1e6, km2: 1e6, ar: 100, ha: 1e4, hektar: 1e4,
            'in²': 0.00064516, in2: 0.00064516, 'ft²': 0.09290304, ft2: 0.09290304, sqft: 0.09290304,
            'yd²': 0.83612736, yd2: 0.83612736, acre: 4046.8564224, acres: 4046.8564224,
            'mi²': 2589988.110336, mi2: 2589988.110336, fussballfeld: 7140, 'fußballfeld': 7140,
        },
    },
    [N_('Speed')]: {
        base: 'm/s',
        units: {
            'm/s': 1, mps: 1, 'km/h': 1 / 3.6, kmh: 1 / 3.6, kph: 1 / 3.6, 'km/s': 1000,
            mph: 0.44704, 'mi/h': 0.44704, kn: 0.514444444, kt: 0.514444444, knoten: 0.514444444,
            knot: 0.514444444, knots: 0.514444444, 'ft/s': 0.3048, fps: 0.3048,
            mach: 343, c: 299792458, lichtgeschwindigkeit: 299792458,
        },
    },
    [N_('Data size')]: {
        base: 'B',
        units: {
            bit: 0.125, bits: 0.125, b: 0.125, B: 1, byte: 1, bytes: 1,
            kbit: 125, Kbit: 125, Mbit: 125e3, mbit: 125e3, Gbit: 125e6, gbit: 125e6, Tbit: 125e9,
            kB: 1e3, KB: 1e3, kb: 1e3, MB: 1e6, mb: 1e6, GB: 1e9, gb: 1e9, TB: 1e12, tb: 1e12, PB: 1e15,
            KiB: 1024, kib: 1024, MiB: 1024 ** 2, mib: 1024 ** 2, GiB: 1024 ** 3, gib: 1024 ** 3,
            TiB: 1024 ** 4, tib: 1024 ** 4, PiB: 1024 ** 5,
        },
    },
    [N_('Data rate')]: {
        base: 'B/s',
        units: {
            'bit/s': 0.125, bps: 0.125, 'kbit/s': 125, kbps: 125, 'Mbit/s': 125e3, mbps: 125e3, Mbps: 125e3,
            'Gbit/s': 125e6, gbps: 125e6, Gbps: 125e6, 'B/s': 1, 'kB/s': 1e3, 'KB/s': 1e3, 'MB/s': 1e6,
            'GB/s': 1e9, 'MiB/s': 1024 ** 2, 'GiB/s': 1024 ** 3,
        },
    },
    [N_('Energy')]: {
        base: 'J',
        units: {
            J: 1, joule: 1, kJ: 1e3, kj: 1e3, MJ: 1e6, mj: 1e6, GJ: 1e9,
            cal: 4.184, kalorie: 4.184, kcal: 4184, kalorien: 4.184,
            Wh: 3600, wh: 3600, kWh: 3.6e6, kwh: 3.6e6, MWh: 3.6e9, mwh: 3.6e9,
            eV: 1.602176634e-19, ev: 1.602176634e-19, BTU: 1055.05585, btu: 1055.05585,
        },
    },
    [N_('Power')]: {
        base: 'W',
        units: {
            mW: 1e-3, W: 1, w: 1, watt: 1, kW: 1e3, kw: 1e3, MW: 1e6, GW: 1e9,
            PS: 735.49875, ps: 735.49875, hp: 745.699872, HP: 745.699872,
        },
    },
    [N_('Pressure')]: {
        base: 'Pa',
        units: {
            Pa: 1, pa: 1, hPa: 100, hpa: 100, kPa: 1e3, kpa: 1e3, MPa: 1e6, mpa: 1e6,
            bar: 1e5, mbar: 100, psi: 6894.757293168, atm: 101325, mmHg: 133.322387415,
            mmhg: 133.322387415, torr: 133.322368421,
        },
    },
    [N_('Angle')]: {
        base: 'rad',
        units: {
            rad: 1, deg: Math.PI / 180, '°': Math.PI / 180, grad: Math.PI / 180, grd: Math.PI / 180,
            gon: Math.PI / 200, turn: 2 * Math.PI, umdrehung: 2 * Math.PI,
            arcmin: Math.PI / 10800, arcsec: Math.PI / 648000,
        },
    },
    [N_('Frequency')]: {
        base: 'Hz',
        units: {
            Hz: 1, hz: 1, kHz: 1e3, khz: 1e3, MHz: 1e6, mhz: 1e6, GHz: 1e9, ghz: 1e9,
            rpm: 1 / 60, 'u/min': 1 / 60,
        },
    },
};

const TEMP_DIM = N_('Temperature');

const TEMPERATURE = {
    C: 'C', '°C': 'C', celsius: 'C', grad_celsius: 'C', '°c': 'C', c: 'C',
    F: 'F', '°F': 'F', fahrenheit: 'F', '°f': 'F', f: 'F',
    K: 'K', kelvin: 'K', k: 'K',
};
const TEMP_LABEL = {C: '°C', F: '°F', K: 'K'};

function toKelvin(v, u) {
    if (u === 'C')
        return v + 273.15;
    if (u === 'F')
        return (v - 32) * 5 / 9 + 273.15;
    return v;
}

function fromKelvin(k, u) {
    if (u === 'C')
        return k - 273.15;
    if (u === 'F')
        return (k - 273.15) * 9 / 5 + 32;
    return k;
}

function normalizeUnit(u) {
    return u.trim()
        .replace(/\^2|\*\*2/g, '²').replace(/\^3|\*\*3/g, '³')
        .replace(/^grad\s+celsius$/i, 'celsius')
        .replace(/\s+/g, ' ');
}

/** Returns {dim, name, factor} or {dim:TEMP_DIM, name, temp} or null. */
function lookupUnit(raw) {
    const u = normalizeUnit(raw);
    // Temperature: only match the bare single letters when they are uppercase,
    // so "c" (speed of light) / "k" are not mistaken.
    if (TEMPERATURE[u] && (u.length > 1 || u === u.toUpperCase()))
        return {dim: TEMP_DIM, name: TEMP_LABEL[TEMPERATURE[u]], temp: TEMPERATURE[u]};
    const lower = u.toLowerCase();
    for (const [dim, def] of Object.entries(DIMENSIONS)) {
        for (const [alias, factor] of Object.entries(def.units)) {
            if (alias === u)
                return {dim, name: alias, factor};
        }
    }
    if (Object.hasOwn(TEMPERATURE, lower) && lower.length > 1)
        return {dim: TEMP_DIM, name: TEMP_LABEL[TEMPERATURE[lower]], temp: TEMPERATURE[lower]};
    // Different case: only if that is unambiguous – "mJ" is not "MJ", "Mb" is not "MB"
    // (m/M is milli or mega, so a mixed-case guess starting with it is refused)
    if (/^[mM]/.test(u) && u !== lower && u !== u.toUpperCase())
        return null;
    const found = [];
    for (const [dim, def] of Object.entries(DIMENSIONS)) {
        for (const [alias, factor] of Object.entries(def.units)) {
            if (alias.toLowerCase() === lower)
                found.push({dim, name: alias, factor});
        }
    }
    const first = found[0];
    return first && found.every(f => f.dim === first.dim && f.factor === first.factor) ? first : null;
}

/**
 * "1.000,5", "1,000.5", "1.000.000", "3,5": the last separator is the decimal one when both
 * kinds occur; one kind several times is a thousands separator; a single one is decimal.
 * @returns {{value:number, comma:boolean}} comma: the decimal separator is a comma
 */
function parseNumber(text) {
    const [, mantissa, exponent = ''] = /^(-?[\d.,]*)(e[+-]?\d+)?$/i.exec(text) ?? [];
    if (mantissa === undefined)
        return {value: NaN, comma: false};
    const dot = mantissa.lastIndexOf('.');
    const comma = mantissa.lastIndexOf(',');
    let decimal = null;
    if (dot >= 0 && comma >= 0)
        decimal = dot > comma ? '.' : ',';
    else if (dot >= 0 && mantissa.indexOf('.') === dot)
        decimal = '.';
    else if (comma >= 0 && mantissa.indexOf(',') === comma)
        decimal = ',';
    const digits = decimal
        ? mantissa.split(decimal === '.' ? ',' : '.').join('').replace(decimal, '.')
        : mantissa.replace(/[.,]/g, '');
    return {value: parseFloat(digits + exponent), comma: decimal ? decimal === ',' : mantissa.includes('.')};
}

const QUERY = new RegExp(
    '^\\s*(-?[\\d.,]+(?:e[+-]?\\d+)?)\\s*' + // value
    '(.+?)\\s+' + // source unit
    '(?:in|to|nach|als|=|->|→)\\s+' +
    '(.+?)\\s*$', 'i');

/**
 * "5 km in mi", "100 °F in °C", "3,5 GiB to MB"
 * @returns {null | {value:number, from:string, to:string, result:number, text:string, dim:string}}
 */
export function convertUnits(input) {
    const m = QUERY.exec(input);
    if (!m)
        return null;
    const {value, comma: decimalComma} = parseNumber(m[1]);
    if (!Number.isFinite(value))
        return null;
    const from = lookupUnit(m[2]);
    const to = lookupUnit(m[3]);
    if (!from || !to || from.dim !== to.dim)
        return null;

    let result;
    if (from.dim === TEMP_DIM)
        result = fromKelvin(toKelvin(value, from.temp), to.temp);
    else
        result = value * from.factor / to.factor;

    const fmt = x => formatNumber(x, decimalComma);
    return {
        value, result, dim: from.dim, from: from.name, to: to.name,
        text: `${fmt(result)} ${to.name}`,
        detail: `${fmt(value)} ${from.name} = ${fmt(result)} ${to.name}  ·  ${_(from.dim)}`,
        copy: fmt(result),
    };
}
