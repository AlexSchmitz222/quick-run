// SPDX-License-Identifier: GPL-2.0-or-later
//
// Looks up single strings in GNU gettext .mo files without parsing the whole
// catalog: the original strings are sorted (byte order), so a binary search
// over the key table finds a msgid in O(log n).
//
// Used to read the German names of apps whose .desktop files carry no
// translations (Ubuntu loads them from language packs at runtime through
// X-Ubuntu-Gettext-Domain / X-GNOME-Gettext-Domain).
//
// Pure JS, testable with `gjs -m`.

const MAGIC = 0x950412de;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function compareBytes(a, b, bOff, bLen) {
    const n = Math.min(a.length, bLen);
    for (let i = 0; i < n; i++) {
        const d = a[i] - b[bOff + i];
        if (d !== 0)
            return d;
    }
    return a.length - bLen;
}

export class MoFile {
    /** @param {Uint8Array} bytes - contents of a .mo file */
    constructor(bytes) {
        this._bytes = bytes;
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        this._little = view.getUint32(0, true) === MAGIC;
        if (!this._little && view.getUint32(0, false) !== MAGIC)
            throw new Error('not a .mo file');
        this._view = view;
        this._count = this._u32(8);
        this._keys = this._u32(12);
        this._values = this._u32(16);
    }

    _u32(off) {
        return this._view.getUint32(off, this._little);
    }

    /** @returns {string|null} the translation (first plural form), or null */
    lookup(msgid) {
        if (!msgid)
            return null;
        const needle = encoder.encode(msgid);
        let lo = 0, hi = this._count - 1;
        while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            const len = this._u32(this._keys + mid * 8);
            const off = this._u32(this._keys + mid * 8 + 4);
            // keys with plural forms are "singular\0plural": compare up to the NUL
            let keyLen = len;
            const nul = this._bytes.subarray(off, off + len).indexOf(0);
            if (nul >= 0)
                keyLen = nul;
            const c = compareBytes(needle, this._bytes, off, keyLen);
            if (c === 0) {
                const vLen = this._u32(this._values + mid * 8);
                const vOff = this._u32(this._values + mid * 8 + 4);
                const value = decoder.decode(this._bytes.subarray(vOff, vOff + vLen)).split('\0')[0];
                return value || null;
            }
            if (c < 0)
                hi = mid - 1;
            else
                lo = mid + 1;
        }
        return null;
    }
}
