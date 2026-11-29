#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-or-later
"""Translation helper for Quick Run (no gettext tools needed).

  tools/i18n.py check     list msgids in the code that are missing from po/de.po
  tools/i18n.py compile   compile po/*.po to <ext>/locale/<lang>/LC_MESSAGES/<domain>.mo
"""
import ast, glob, json, os, re, struct, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXT = os.path.join(ROOT, 'quickrun@alexschmitz222.github.io')
DOMAIN = json.load(open(os.path.join(EXT, 'metadata.json')))['gettext-domain']
CALL = re.compile(r"""\bN?_\(\s*('(?:[^'\\]|\\.)*'(?:\s*\+\s*'(?:[^'\\]|\\.)*')*)\s*[,)]""", re.S)


def js_string(lit):
    # concatenated single-quoted JS literals → Python str
    parts = re.findall(r"'((?:[^'\\]|\\.)*)'", lit)
    return ''.join(ast.literal_eval("'" + p + "'") for p in parts)


def msgids():
    ids = {}
    for path in sorted(glob.glob(os.path.join(EXT, '**', '*.js'), recursive=True)):
        src = open(path, encoding='utf-8').read()
        for m in CALL.finditer(src):
            ids.setdefault(js_string(m.group(1)), os.path.relpath(path, EXT))
    return ids


def parse_po(path):
    entries, cur, key = {}, {}, None
    def flush():
        if 'msgid' in cur:
            entries[cur['msgid']] = cur.get('msgstr', '')
    for line in open(path, encoding='utf-8'):
        line = line.strip()
        if not line or line.startswith('#'):
            continue
        m = re.match(r'(msgid|msgstr)\s+(".*")$', line)
        if m:
            if m.group(1) == 'msgid':
                flush(); cur = {}
            key = m.group(1)
            cur[key] = ast.literal_eval(m.group(2))
        elif line.startswith('"'):
            cur[key] += ast.literal_eval(line)
    flush()
    return entries


def write_mo(entries, path):
    items = sorted((k, v) for k, v in entries.items() if v or k == '')
    keys = [k.encode() for k, _ in items]
    vals = [v.encode() for _, v in items]
    n = len(items)
    kstart = 7 * 4
    vstart = kstart + n * 8
    data_start = vstart + n * 8
    offsets, blob = [], b''
    for b in keys + vals:
        offsets.append((len(b), data_start + len(blob)))
        blob += b + b'\0'
    out = struct.pack('<7I', 0x950412de, 0, n, kstart, vstart, 0, 0)
    for ln, off in offsets:
        out += struct.pack('<2I', ln, off)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, 'wb').write(out + blob)


def main():
    cmd = sys.argv[1] if len(sys.argv) > 1 else 'check'
    pos = sorted(glob.glob(os.path.join(ROOT, 'po', '*.po')))
    if cmd == 'check':
        ids = msgids()
        bad = False
        for po in pos:
            entries = parse_po(po)
            missing = [i for i in ids if not entries.get(i)]
            unused = [i for i in entries if i and i not in ids]
            for i in missing:
                print(f'{os.path.basename(po)}: missing  {i!r}  ({ids[i]})'); bad = True
            for i in unused:
                print(f'{os.path.basename(po)}: unused   {i!r}')
        print(f'{len(ids)} msgids, {len(pos)} translation(s)', '' if bad else '- complete')
        sys.exit(1 if bad else 0)
    if cmd == 'compile':
        for po in pos:
            lang = os.path.splitext(os.path.basename(po))[0]
            entries = parse_po(po)
            entries[''] = 'Content-Type: text/plain; charset=UTF-8\n'
            dest = os.path.join(EXT, 'locale', lang, 'LC_MESSAGES', DOMAIN + '.mo')
            write_mo(entries, dest)
            print('wrote', os.path.relpath(dest, ROOT), f'({len(entries) - 1} strings)')


if __name__ == '__main__':
    main()
