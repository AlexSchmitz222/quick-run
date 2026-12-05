// SPDX-License-Identifier: GPL-2.0-or-later
//
// Expression parser, evaluator and single-variable equation solver.
// Pure JS (no GNOME imports) so it can be unit-tested with plain `gjs -m`.

import {_, format} from './i18n.js';

const CONSTANTS = {
    pi: Math.PI, 'π': Math.PI, e: Math.E, tau: 2 * Math.PI, 'τ': 2 * Math.PI,
    phi: (1 + Math.sqrt(5)) / 2, 'φ': (1 + Math.sqrt(5)) / 2,
};

function factorial(n) {
    if (n < 0 || !Number.isInteger(n))
        return gamma(n + 1);
    if (n > 170)
        return Infinity;
    let r = 1;
    for (let i = 2; i <= n; i++)
        r *= i;
    return r;
}

// Lanczos approximation, used for non-integer factorials.
function gamma(z) {
    if (z < 0.5)
        return Math.PI / (Math.sin(Math.PI * z) * gamma(1 - z));
    const g = 7;
    const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028,
        771.32342877765313, -176.61502916214059, 12.507343278686905,
        -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
    z -= 1;
    let x = c[0];
    for (let i = 1; i < g + 2; i++)
        x += c[i] / (z + i);
    const t = z + g + 0.5;
    return Math.sqrt(2 * Math.PI) * t ** (z + 0.5) * Math.exp(-t) * x;
}

function nCr(n, k) {
    if (k < 0 || k > n)
        return 0;
    k = Math.min(k, n - k);
    let r = 1;
    for (let i = 1; i <= k; i++)
        r = r * (n - k + i) / i;
    return Math.round(r);
}

function gcd(a, b) {
    a = Math.abs(a); b = Math.abs(b);
    while (b) [a, b] = [b, a % b];
    return a;
}

const FUNCTIONS = {
    sin: Math.sin, cos: Math.cos, tan: Math.tan,
    asin: Math.asin, acos: Math.acos, atan: Math.atan, atan2: Math.atan2,
    arcsin: Math.asin, arccos: Math.acos, arctan: Math.atan,
    sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
    sqrt: Math.sqrt, wurzel: Math.sqrt, cbrt: Math.cbrt,
    root: (x, n) => (x < 0 && n % 2 === 1 ? -((-x) ** (1 / n)) : x ** (1 / n)),
    abs: Math.abs, exp: Math.exp,
    ln: Math.log, log10: Math.log10, lg: Math.log10, log2: Math.log2, ld: Math.log2,
    log: (x, b) => (b === undefined ? Math.log10(x) : Math.log(x) / Math.log(b)),
    floor: Math.floor, ceil: Math.ceil, round: Math.round, trunc: Math.trunc,
    sign: Math.sign, sgn: Math.sign,
    min: Math.min, max: Math.max,
    fact: factorial, gamma,
    ncr: nCr, binom: nCr, npr: (n, k) => factorial(n) / factorial(n - k),
    gcd, ggt: gcd,
    lcm: (a, b) => Math.abs(a * b) / gcd(a, b), kgv: (a, b) => Math.abs(a * b) / gcd(a, b),
    deg: x => x * 180 / Math.PI, rad: x => x * Math.PI / 180,
};

/** How many arguments a function takes at most (min and max take any number). */
const maxArgs = name => (name === 'min' || name === 'max' ? Infinity : FUNCTIONS[name].length);

const FUNC_NAMES = Object.keys(FUNCTIONS).sort((a, b) => b.length - a.length);
const CONST_NAMES = Object.keys(CONSTANTS).sort((a, b) => b.length - a.length);

export class CalcError extends Error {}

// ---------------------------------------------------------------- tokenizer

function tokenize(src) {
    const tokens = [];
    let i = 0;
    // Stack telling whether each open paren belongs to a function call,
    // used to decide whether ',' is an argument separator or a decimal comma.
    const parenIsCall = [];

    const push = (type, value) => tokens.push({type, value});

    while (i < src.length) {
        const ch = src[i];

        if (/\s/.test(ch)) {
            i++;
            continue;
        }

        // Number literals: hex/bin/oct, decimal with '.' or German ',' and exponent.
        let m = /^0x[0-9a-f]+|^0b[01]+|^0o[0-7]+/i.exec(src.slice(i));
        if (m) {
            const s = m[0];
            const base = {x: 16, b: 2, o: 8}[s[1].toLowerCase()];
            push('num', parseInt(s.slice(2), base));
            i += s.length;
            continue;
        }
        m = /^(\d+(?:[.,]\d+)?|[.,]\d+)(?:e[+-]?\d+)?/i.exec(src.slice(i));
        if (m && /[\d.]/.test(ch)) {
            let s = m[0];
            const call = parenIsCall.length ? parenIsCall[parenIsCall.length - 1] : false;
            if (s.includes(',') && call && maxArgs(call) > 1) {
                // Inside f(a,b) of a function with several arguments: ',' separates them. With
                // one argument, sqrt(2,25) is a German decimal comma.
                // Only take the part before it.
                s = s.slice(0, s.indexOf(','));
            }
            // Thousands separators like 1.000.000 are not supported; keep it simple.
            push('num', parseFloat(s.replace(',', '.')));
            i += s.length;
            continue;
        }

        m = /^[a-zA-Zπτφ_]+\d*/.exec(src.slice(i));
        if (m) {
            const lower = m[0].toLowerCase();
            // Exact names first, then the longest known prefix ("sinx" → sin x,
            // "pix" → pi x); anything else is a single-letter variable, so
            // "2xy" becomes 2·x·y.
            const exactOrPrefix = name => lower === name || lower.startsWith(name);
            if (lower === 'mod') {
                push('op', 'mod');
                i += 3;
                continue;
            }
            const fn = Object.hasOwn(FUNCTIONS, lower) ? lower : FUNC_NAMES.find(exactOrPrefix);
            const cn = Object.hasOwn(CONSTANTS, lower) ? lower : CONST_NAMES.find(exactOrPrefix);
            if (fn && (!cn || fn.length >= cn.length)) {
                push('func', fn);
                i += fn.length;
            } else if (cn) {
                push('ident', cn);
                i += cn.length;
            } else {
                push('ident', lower[0]);
                i += 1;
            }
            continue;
        }

        if (ch === '(') {
            const prev = tokens[tokens.length - 1];
            parenIsCall.push(prev?.type === 'func' ? prev.value : false);
            push('(', ch);
        } else if (ch === ')') {
            parenIsCall.pop();
            push(')', ch);
        } else if (ch === ',' || ch === ';') {
            push(',', ch);
        } else if ('+-*/^!%|='.includes(ch)) {
            push('op', ch);
        } else if (ch === '×' || ch === '·' || ch === '⋅') {
            push('op', '*');
        } else if (ch === '÷' || ch === ':') {
            push('op', '/');
        } else if (ch === '−') {
            push('op', '-');
        } else if (ch === '²' || ch === '³') {
            push('op', '^');
            push('num', ch === '²' ? 2 : 3);
        } else if (ch === '°') {
            push('op', '°');
        } else if (ch === '√') {
            push('func', 'sqrt');
        } else {
            throw new CalcError(format(_('Unexpected character “%s”'), ch));
        }
        i++;
    }
    return tokens;
}

// ------------------------------------------------------------------- parser
// AST nodes: {t:'num',v} {t:'var',n} {t:'neg',a} {t:'bin',op,a,b} {t:'call',f,args}
//            {t:'post',op,a}

class Parser {
    constructor(tokens) {
        this.toks = tokens;
        this.pos = 0;
    }

    peek() {
        return this.toks[this.pos];
    }

    next() {
        return this.toks[this.pos++];
    }

    isOp(tok, ...ops) {
        return tok && tok.type === 'op' && ops.includes(tok.value);
    }

    expect(type) {
        const t = this.next();
        if (!t || t.type !== type)
            throw new CalcError(format(_('“%s” expected'), type));
        return t;
    }

    parse() {
        const node = this.add();
        if (this.pos < this.toks.length)
            throw new CalcError(_('Unexpected input after the expression'));
        return node;
    }

    add() {
        let node = this.mul();
        while (this.isOp(this.peek(), '+', '-')) {
            const op = this.next().value;
            const rhs = this.mul();
            // "200 + 15%" → 200 + 200*0.15 (calculator-style percentages)
            if (rhs.t === 'post' && rhs.op === '%')
                node = {t: 'bin', op, a: node, b: {t: 'bin', op: '*', a: node, b: rhs}};
            else
                node = {t: 'bin', op, a: node, b: rhs};
        }
        return node;
    }

    startsOperand(tok) {
        return tok && (tok.type === 'num' || tok.type === 'ident' ||
            tok.type === 'func' || tok.type === '(');
    }

    mul() {
        let node = this.unary();
        for (;;) {
            const tok = this.peek();
            if (this.isOp(tok, '*', '/', 'mod')) {
                this.next();
                node = {t: 'bin', op: tok.value, a: node, b: this.unary()};
            } else if (this.startsOperand(tok)) {
                // implicit multiplication: 2x, 3(4+1), 2pi, (a)(b) – but never between two
                // numbers: "1.000.000" or "2 3" would silently be a product
                if (tok.type === 'num')
                    throw new CalcError(_('Two numbers in a row – an operator is missing'));
                node = {t: 'bin', op: '*', a: node, b: this.pow()};
            } else {
                return node;
            }
        }
    }

    unary() {
        if (this.isOp(this.peek(), '-')) {
            this.next();
            return {t: 'neg', a: this.unary()};
        }
        if (this.isOp(this.peek(), '+')) {
            this.next();
            return this.unary();
        }
        return this.pow();
    }

    pow() {
        const base = this.postfix();
        if (this.isOp(this.peek(), '^')) {
            this.next();
            return {t: 'bin', op: '^', a: base, b: this.unary()};
        }
        return base;
    }

    postfix() {
        let node = this.primary();
        while (this.isOp(this.peek(), '!', '%', '°')) {
            const op = this.next().value;
            node = {t: 'post', op, a: node};
        }
        return node;
    }

    primary() {
        const tok = this.next();
        if (!tok)
            throw new CalcError(_('Incomplete expression'));

        switch (tok.type) {
        case 'num':
            return {t: 'num', v: tok.value};
        case 'ident':
            return {t: 'var', n: tok.value};
        case '(': {
            const node = this.add();
            this.expect(')');
            return node;
        }
        case 'func': {
            const args = [];
            if (this.peek()?.type === '(') {
                this.next();
                if (this.peek()?.type !== ')') {
                    args.push(this.add());
                    while (this.peek()?.type === ',') {
                        this.next();
                        args.push(this.add());
                    }
                }
                this.expect(')');
            } else {
                // "sin 30", "sqrt 2": function applied to the next power term
                args.push(this.pow());
            }
            return {t: 'call', f: tok.value, args};
        }
        case 'op':
            if (tok.value === '|') {
                const node = this.add();
                if (!this.isOp(this.next(), '|'))
                    throw new CalcError(format(_('“%s” expected'), '|'));
                return {t: 'call', f: 'abs', args: [node]};
            }
        // fallthrough
        default:
            throw new CalcError(format(_('Unexpected “%s”'), tok.value));
        }
    }
}

// ---------------------------------------------------------------- evaluator

function evaluate(node, env) {
    switch (node.t) {
    case 'num':
        return node.v;
    case 'var':
        if (env && node.n in env)
            return env[node.n];
        if (Object.hasOwn(CONSTANTS, node.n))
            return CONSTANTS[node.n];
        throw new CalcError(format(_('Unknown variable “%s”'), node.n));
    case 'neg':
        return -evaluate(node.a, env);
    case 'post': {
        const a = evaluate(node.a, env);
        if (node.op === '!')
            return factorial(a);
        if (node.op === '%')
            return a / 100;
        return a * Math.PI / 180; // °
    }
    case 'call':
        if (node.args.length > maxArgs(node.f))
            throw new CalcError(format(_('“%s” takes %d argument(s)'), node.f, maxArgs(node.f)));
        return FUNCTIONS[node.f](...node.args.map(a => evaluate(a, env)));
    case 'bin': {
        const a = evaluate(node.a, env);
        const b = evaluate(node.b, env);
        switch (node.op) {
        case '+': return a + b;
        case '-': return a - b;
        case '*': return a * b;
        case '/': return a / b;
        case 'mod': return ((a % b) + b) % b;
        case '^':
            // real odd roots of negatives, e.g. (-8)^(1/3)
            if (a < 0 && !Number.isInteger(b)) {
                const inv = 1 / b;
                if (Math.abs(inv - Math.round(inv)) < 1e-9 && Math.round(inv) % 2 !== 0)
                    return -((-a) ** b);
            }
            return a ** b;
        }
    }
    }
    throw new CalcError(_('Internal error'));
}

function freeVariables(node, out = new Set()) {
    switch (node.t) {
    case 'var':
        if (!(node.n in CONSTANTS))
            out.add(node.n);
        break;
    case 'neg': case 'post':
        freeVariables(node.a, out);
        break;
    case 'call':
        node.args.forEach(a => freeVariables(a, out));
        break;
    case 'bin':
        freeVariables(node.a, out);
        freeVariables(node.b, out);
        break;
    }
    return out;
}

function hasOperation(node) {
    return node.t !== 'num' && !(node.t === 'neg' && node.a.t === 'num');
}

// ------------------------------------------------------------------- solver

function solve(f) {
    const xs = [];
    for (let i = -2000; i <= 2000; i++)
        xs.push(i / 100); // -20 … 20, step 0.01
    for (let k = 1.3; k <= 7; k += 0.01) {
        xs.push(10 ** k);
        xs.push(-(10 ** k));
    }
    xs.sort((a, b) => a - b);

    const ys = xs.map(x => {
        try {
            return f(x);
        } catch {
            return NaN;
        }
    });

    const finite = ys.filter(Number.isFinite);
    if (finite.length === 0)
        return {kind: 'none'};
    if (finite.every(y => Math.abs(y) < 1e-12))
        return {kind: 'all'};
    if (finite.every(y => Math.abs(y - finite[0]) < 1e-12))
        return {kind: 'none'};

    const roots = [];
    const tol = x => 1e-9 * Math.max(1, Math.abs(x));
    const newton = x => {
        for (let k = 0; k < 60; k++) {
            const h = 1e-7 * Math.max(1, Math.abs(x));
            const fx = f(x);
            const d = (f(x + h) - f(x - h)) / (2 * h);
            if (!Number.isFinite(fx) || !Number.isFinite(d) || d === 0)
                return x;
            const nx = x - fx / d;
            if (Math.abs(nx - x) < tol(x))
                return nx;
            x = nx;
        }
        return x;
    };

    const addRoot = r0 => {
        // polish with Newton; keep the better of both
        let r = r0;
        const rn = newton(r0);
        if (Number.isFinite(f(rn)) && Math.abs(f(rn)) <= Math.abs(f(r0)) &&
            Math.abs(rn - r0) < 1e-3 * Math.max(1, Math.abs(r0)))
            r = rn;
        const fr = f(r);
        if (!Number.isFinite(fr) || Math.abs(fr) > 1e-7 * Math.max(1, Math.abs(r)))
            return; // pole or not converged
        if (!roots.some(q => Math.abs(q - r) < 1e-6 * Math.max(1, Math.abs(r))))
            roots.push(r);
    };

    const bisect = (a, b, fa) => {
        for (let k = 0; k < 200 && b - a > tol(a); k++) {
            const m = (a + b) / 2;
            const fm = f(m);
            if (fm === 0)
                return m;
            if (Math.sign(fm) === Math.sign(fa)) {
                a = m; fa = fm;
            } else {
                b = m;
            }
        }
        return (a + b) / 2;
    };


    for (let i = 0; i < xs.length; i++) {
        const y = ys[i];
        if (!Number.isFinite(y))
            continue;
        if (y === 0) {
            addRoot(xs[i]);
            continue;
        }
        const y2 = ys[i + 1];
        if (Number.isFinite(y2) && y2 !== 0 && Math.sign(y) !== Math.sign(y2))
            addRoot(bisect(xs[i], xs[i + 1], y));
        // touching roots (e.g. x^2 = 0): local minimum of |f|
        const y0 = ys[i - 1];
        if (Number.isFinite(y0) && Number.isFinite(y2) &&
            Math.abs(y) <= Math.abs(y0) && Math.abs(y) <= Math.abs(y2) &&
            Math.sign(y0) === Math.sign(y) && Math.sign(y2) === Math.sign(y))
            addRoot(newton(xs[i]));
    }

    roots.sort((a, b) => Math.abs(a) - Math.abs(b) || a - b);
    const many = roots.length > 6;
    const shown = roots.slice(0, 6).sort((a, b) => a - b);
    return shown.length ? {kind: 'roots', roots: shown, many} : {kind: 'none'};
}

// --------------------------------------------------------------- formatting

export function formatNumber(x, decimalComma = false) {
    if (Number.isNaN(x))
        return _('undefined');
    if (!Number.isFinite(x))
        return x > 0 ? '∞' : '-∞';
    if (Math.abs(x - Math.round(x)) < 1e-9 * Math.max(1, Math.abs(x)))
        x = Math.round(x);
    if (Object.is(x, -0))
        x = 0;
    let s;
    const ax = Math.abs(x);
    if (ax !== 0 && (ax >= 1e15 || ax < 1e-6))
        s = x.toExponential(10).replace(/\.?0+e/, 'e');
    else
        s = String(Number(x.toPrecision(12)));
    return decimalComma ? s.replace('.', ',') : s;
}

// --------------------------------------------------------------- public API

/**
 * @param {string} input
 * @returns {null | {kind:'value', value:number, text:string}
 *                  | {kind:'equation', variable:string, text:string, values:number[]}}
 * Returns null if the input doesn't look like math at all (so callers can stay
 * silent); throws CalcError for input that looks like math but is invalid.
 */
export function calculate(input) {
    let src = input.trim();
    if (!src || !/[\dπτφ]|\b(pi|e|tau|phi)\b/i.test(src))
        return null;
    const decimalComma = /\d,\d/.test(src) && !/\d\.\d/.test(src);

    const sides = src.split('=');
    if (sides.length > 2)
        throw new CalcError(_('Only one “=” allowed'));
    if (sides.length === 2 && sides[1].trim() === '')
        src = sides[0]; // "3+4=" → just evaluate

    if (sides.length === 2 && sides[1].trim() !== '') {
        const lhs = new Parser(tokenize(sides[0])).parse();
        const rhs = new Parser(tokenize(sides[1])).parse();
        const vars = new Set([...freeVariables(lhs), ...freeVariables(rhs)]);
        if (vars.size === 0) {
            const ok = Math.abs(evaluate(lhs) - evaluate(rhs)) < 1e-9;
            return {kind: 'value', value: ok ? 1 : 0, text: ok ? _('true') : _('false')};
        }
        if (vars.size > 1)
            throw new CalcError(format(_('More than one unknown (%s)'), [...vars].join(', ')));
        const v = [...vars][0];
        const f = x => evaluate(lhs, {[v]: x}) - evaluate(rhs, {[v]: x});
        const res = solve(f);
        let text;
        if (res.kind === 'all')
            text = format(_('True for every %s'), v);
        else if (res.kind === 'none')
            text = _('No real solution');
        else
            text = res.roots.map(r => `${v} = ${formatNumber(r, decimalComma)}`).join(';  ') +
                (res.many ? '  …' : '');
        return {kind: 'equation', variable: v, text, values: res.roots ?? []};
    }

    const ast = new Parser(tokenize(src)).parse();
    const vars = freeVariables(ast);
    if (vars.size > 0)
        throw new CalcError(format(_('Unknown variable “%s” (an equation needs “=”)'), [...vars][0]));
    if (!hasOperation(ast))
        return null; // a plain number isn't worth a result
    const value = evaluate(ast);
    return {kind: 'value', value, text: formatNumber(value, decimalComma)};
}

/**
 * Heuristic: is this input meant as math? Used to decide whether a parse error
 * is worth showing (for "2+" yes, for "hallo 2" no).
 */
export function looksLikeMath(input) {
    if (!/[\d]/.test(input) || !/[-+*/^=()!%²³√]/.test(input))
        return false;
    let rest = input.toLowerCase();
    for (const name of [...FUNC_NAMES, ...CONST_NAMES, 'mod'])
        rest = rest.split(name).join(' ');
    const letters = new Set(rest.replace(/0x[0-9a-f]+|\d+e\d+/g, '').match(/[a-zäöüß]/g) ?? []);
    return letters.size <= 1;
}

/** "255 in hex", "0xff in dec", "42 in bin" */
export function convertBase(input) {
    const m = /^\s*(.+?)\s+(?:in|to|nach|als)\s+(hex|bin|oct|okt|dec|dez)\s*$/i.exec(input);
    if (!m)
        return null;
    const n = evaluate(new Parser(tokenize(m[1])).parse());
    if (!Number.isInteger(n))
        throw new CalcError(_('Only whole numbers can be converted'));
    const t = m[2].toLowerCase();
    const sign = n < 0 ? '-' : '';
    const a = Math.abs(n);
    if (t === 'hex')
        return sign + '0x' + a.toString(16).toUpperCase();
    if (t === 'bin')
        return sign + '0b' + a.toString(2);
    if (t === 'oct' || t === 'okt')
        return sign + '0o' + a.toString(8);
    return String(n);
}
