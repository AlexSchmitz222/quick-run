// SPDX-License-Identifier: GPL-2.0-or-later
//
// Base64 encode/decode (UTF-8, standard and URL-safe alphabet).
// Pure JS, testable with `gjs -m`.

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const LOOKUP = new Map([...ALPHABET].map((c, i) => [c, i]));

export function encodeBase64(text) {
    const bytes = new TextEncoder().encode(text);
    let out = '';
    for (let i = 0; i < bytes.length; i += 3) {
        const [a, b = 0, c = 0] = [bytes[i], bytes[i + 1], bytes[i + 2]];
        const n = (a << 16) | (b << 8) | c;
        out += ALPHABET[(n >> 18) & 63] + ALPHABET[(n >> 12) & 63] +
            (i + 1 < bytes.length ? ALPHABET[(n >> 6) & 63] : '=') +
            (i + 2 < bytes.length ? ALPHABET[n & 63] : '=');
    }
    return out;
}

/**
 * Decodes standard or URL-safe Base64 (padding optional, whitespace ignored).
 * Returns null unless the result is valid, printable UTF-8 text.
 */
export function decodeBase64(input) {
    const s = input.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
    if (!s || s.length % 4 === 1 || /[^A-Za-z0-9+/]/.test(s))
        return null;
    const bytes = [];
    let buf = 0, bits = 0;
    for (const ch of s) {
        buf = (buf << 6) | LOOKUP.get(ch);
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            bytes.push((buf >> bits) & 0xff);
        }
    }
    let text;
    try {
        text = new TextDecoder('utf-8', {fatal: true}).decode(new Uint8Array(bytes));
    } catch {
        return null;
    }
    // reject binary garbage: allow printable chars plus tab/newline
    // eslint-disable-next-line no-control-regex -- matching control characters is the point
    if (!text || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f�]/.test(text))
        return null;
    return text;
}

/**
 * Heuristic for auto-detection without a keyword: long enough, Base64 alphabet
 * only, and not just a plain word or number.
 */
export function looksLikeBase64(input) {
    const s = input.trim();
    if (s.length < 8 || /\s/.test(s) || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(s))
        return false;
    if (/^[a-z]+$/i.test(s) || /^\d+$/.test(s))
        return false;
    // padded/standard length, or contains typical Base64 mix of cases and digits
    const mixed = /[a-z]/.test(s) && /[A-Z]/.test(s) && /[0-9+/=]/.test(s);
    return (s.replace(/=+$/, '').length % 4 !== 1) && (s.endsWith('=') || mixed);
}

const ENCODE_RE = /^(?:b64|base64)(?:\s*(?:enc|encode|kodieren|kodiere|verschlüsseln))?\s+(.+)$/is;
const DECODE_RE = /^(?:b64d|base64d|(?:b64|base64)\s*(?:dec|decode|dekodieren|dekodiere|entschlüsseln))\s+(.+)$/is;

function unquote(s) {
    const t = s.trim();
    return /^".*"$/s.test(t) && t.length >= 2 ? t.slice(1, -1) : t;
}

/**
 * @returns {null | {encoded?:string, decoded?:string|null, explicit:boolean, input:string}}
 *   explicit = the user typed a keyword (b64 …); otherwise auto-detected.
 */
export function base64Query(query) {
    const q = query.trim();
    let m = DECODE_RE.exec(q);
    if (m) {
        const input = unquote(m[1]);
        return {decoded: decodeBase64(input), explicit: true, input};
    }
    m = ENCODE_RE.exec(q);
    if (m) {
        const input = unquote(m[1]);
        return {encoded: encodeBase64(input), decoded: decodeBase64(input), explicit: true, input};
    }
    if (looksLikeBase64(q)) {
        const decoded = decodeBase64(q);
        if (decoded)
            return {decoded, explicit: false, input: q};
    }
    return null;
}
