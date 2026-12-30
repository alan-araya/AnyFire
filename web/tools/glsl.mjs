// Leitor do subconjunto de GLSL que o addon do Godot usa: pré-processador, léxico e sintaxe.
// Serve aos kernels de cálculo (.glsl) e aos arquivos de funções de desenho (.gdshaderinc). O resultado
// é uma árvore que o wgsl.mjs (WebGPU) e o essl.mjs (WebGL 2) escrevem na linguagem de cada um.
import fs from 'node:fs';
import path from 'node:path';

// ---------------------------------------------------------------- léxico

const TOK = /\s+|(0[xX][0-9a-fA-F]+[uU]?|(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?[fFuU]?)|([A-Za-z_]\w*)|(<<=|>>=|\+\+|--|<=|>=|==|!=|&&|\|\||\^\^|<<|>>|[-+*/%&|^]=|[-+*/%&|^~!<>=?:;,.(){}[\]])/gy;

function lex(s) {
	const out = [];
	TOK.lastIndex = 0;
	while (TOK.lastIndex < s.length) {
		const at = TOK.lastIndex;
		const m = TOK.exec(s);
		if (!m) throw new Error('léxico: ' + s.slice(at, at + 40));
		if (m[1] !== undefined) out.push({ k: 'num', v: m[1] });
		else if (m[2] !== undefined) out.push({ k: 'id', v: m[2] });
		else if (m[3] !== undefined) out.push({ k: 'op', v: m[3] });
	}
	return out;
}

// ---------------------------------------------------------------- pré-processador

// Condição de um #if: só nomes de macros, números e operadores.
function test(expr, macros) {
	const s = expand(lex(expr), macros).map((t) => (t.k === 'id' ? '0' : t.v)).join(' ');
	if (!/^[\d\s.()!=<>&|+*/-]*$/.test(s)) throw new Error('#if: ' + expr);
	return Boolean(Function(`return (${s})`)());
}

function gather(file, macros, out, find) {
	// (o // de "res://" num #include não é comentário)
	const text = fs.readFileSync(file, 'utf8').replace(/\r/g, '').replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(?<!:)\/\/[^\n]*/g, '').replace(/\\\n/g, ' ');
	const stack = [];
	for (const line of text.split('\n')) {
		const m = line.match(/^\s*#\s*(\w+|\[compute\])\s*(.*)$/);
		if (!m) {
			if (stack.every(Boolean)) out.push(line);
			continue;
		}
		const [, d, rest] = m;
		if (d === 'ifdef') stack.push(macros.has(rest.trim()));
		else if (d === 'ifndef') stack.push(!macros.has(rest.trim()));
		else if (d === 'if') stack.push(stack.every(Boolean) && test(rest, macros));
		else if (d === 'else') stack.push(!stack.pop());
		else if (d === 'endif') stack.pop();
		else if (!stack.every(Boolean)) continue;
		else if (d === 'include') gather(find(rest.match(/"(.+)"/)[1], file), macros, out, find);
		else if (d === 'define') {
			const f = rest.match(/^(\w+)\(([^)]*)\)\s*(.*)$/);
			if (f) macros.set(f[1], { params: f[2].split(',').map((x) => x.trim()), body: lex(f[3]) });
			else {
				const o = rest.match(/^(\w+)\s*(.*)$/);
				macros.set(o[1], { params: null, body: lex(o[2]) });
			}
		}
	}
}

function expand(toks, macros, hide = new Set()) {
	const out = [];
	for (let i = 0; i < toks.length; i++) {
		const t = toks[i];
		const m = t.k === 'id' && !hide.has(t.v) ? macros.get(t.v) : null;
		if (!m) { out.push(t); continue; }
		const h = new Set(hide).add(t.v);
		if (!m.params) { out.push(...expand(m.body, macros, h)); continue; }
		if (toks[i + 1]?.v !== '(') { out.push(t); continue; }
		const args = [[]];
		let d = 0;
		let j = i + 1;
		for (; ; j++) {
			const v = toks[j].v;
			if (v === '(' && d++ === 0) continue;
			if (v === ')' && --d === 0) break;
			if (v === ',' && d === 1) args.push([]);
			else args.at(-1).push(toks[j]);
		}
		const a = args.map((x) => expand(x, macros, hide));
		const body = m.body.flatMap((x) => (m.params.includes(x.v) ? a[m.params.indexOf(x.v)] : [x]));
		out.push(...expand(body, macros, h));
		i = j;
	}
	return out;
}

// ---------------------------------------------------------------- sintaxe

export const TYPES = new Set('void bool int uint float vec2 vec3 vec4 ivec2 ivec3 ivec4 uvec2 uvec3 uvec4 bvec2 bvec3 bvec4 mat3 mat4'.split(' '));
const PREC = { '||': 1, '^^': 2, '&&': 3, '|': 4, '^': 5, '&': 6, '==': 7, '!=': 7, '<': 8, '>': 8, '<=': 8, '>=': 8, '<<': 9, '>>': 9, '+': 10, '-': 10, '*': 11, '/': 11, '%': 11 };
const ASSIGN = new Set(['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=']);

class Parser {
	constructor(toks) {
		this.t = toks;
		this.i = 0;
		this.structs = new Map();
		this.out = { local: [1, 1, 1], res: [], blocks: [], structs: [], globals: [], uniforms: [], funcs: [] };
	}
	get v() { return this.t[this.i]?.v; }
	is(x) { return this.v === x; }
	take() { return this.t[this.i++]; }
	eat(x) { if (this.is(x)) { this.i++; return true; } return false; }
	need(x) { if (!this.eat(x)) throw new Error(`esperava ${x}, veio ${this.t.slice(this.i, this.i + 8).map((y) => y.v).join(' ')}`); }
	isType(k = 0) { const x = this.t[this.i + k]; return x?.k === 'id' && (TYPES.has(x.v) || this.structs.has(x.v)); }
	constInt() {
		let s = '';
		while (!this.is(']')) s += this.take().v;
		return s === '' ? 0 : Function(`return (${s})`)();
	}
	arraySuffix() {
		if (!this.eat('[')) return null;
		const n = this.constInt();
		this.need(']');
		return n;
	}

	program() {
		while (this.i < this.t.length) {
			if (this.is('layout')) this.layout();
			else if (this.is('uniform')) this.uniform();
			else if (this.is('struct')) {
				this.take();
				const name = this.take().v;
				this.structs.set(name, null);
				const members = this.members();
				this.need(';');
				this.structs.set(name, members);
				this.out.structs.push({ name, members });
			} else {
				let space = 'private';
				if (this.eat('shared')) space = 'workgroup';
				if (this.eat('const')) space = 'const';
				const type = this.take().v;
				const name = this.take().v;
				if (this.eat('(')) { this.func(type, name); continue; }
				const n = this.arraySuffix();
				const init = this.eat('=') ? this.initializer() : null;
				this.need(';');
				this.out.globals.push({ space, name, type: n === null ? type : { el: type, n }, init });
			}
		}
		return this.out;
	}
	members() {
		const m = [];
		this.need('{');
		while (!this.eat('}')) {
			const type = this.take().v;
			const name = this.take().v;
			const n = this.arraySuffix();
			this.need(';');
			m.push({ name, type: n === null ? type : { el: type, n } });
		}
		return m;
	}
	// uniform do Godot: `uniform vec3 smoke_color : source_color = vec3(0.16);`
	uniform() {
		this.need('uniform');
		const type = this.take().v;
		const name = this.take().v;
		const n = this.arraySuffix();
		const hints = [];
		if (this.eat(':')) {
			while (!this.is('=') && !this.is(';')) {
				const h = this.take().v;
				if (h === ',') continue;
				hints.push(h);
				if (this.eat('(')) while (!this.eat(')')) this.take();
			}
		}
		const init = this.eat('=') ? this.initializer() : null;
		this.need(';');
		this.out.uniforms.push({ name, type: n === null ? type : { el: type, n }, hints, init });
	}
	layout() {
		this.need('layout');
		this.need('(');
		const q = {};
		while (!this.eat(')')) {
			const k = this.take().v;
			q[k] = this.eat('=') ? Number(this.take().v) : true;
			this.eat(',');
		}
		if (this.eat('in')) {
			this.need(';');
			this.out.local = [q.local_size_x ?? 1, q.local_size_y ?? 1, q.local_size_z ?? 1];
			return;
		}
		const quals = new Set();
		while (['uniform', 'restrict', 'readonly', 'writeonly', 'buffer', 'coherent'].includes(this.v)) quals.add(this.take().v);
		const type = this.take().v;
		if (/^(sampler|image)/.test(type)) {
			const name = this.take().v;
			this.need(';');
			const fmt = Object.keys(q).find((k) => /^(rgba|rg|r)\d+f?$/.test(k));
			this.out.res.push({ name, type, binding: q.binding, fmt, access: quals.has('writeonly') ? 'write' : 'read_write' });
			return;
		}
		const members = this.members();
		const name = this.take().v;
		this.need(';');
		const space = q.push_constant ? 'push' : quals.has('buffer') ? (quals.has('readonly') ? 'read' : 'read_write') : 'uniform';
		this.out.blocks.push({ name, struct: type, members, binding: q.binding ?? 0, space });
	}
	func(ret, name) {
		const params = [];
		while (!this.eat(')')) {
			let dir = 'in';
			while (['in', 'out', 'inout', 'const'].includes(this.v)) { const d = this.take().v; if (d !== 'const') dir = d; }
			params.push({ type: this.take().v, name: this.take().v, dir });
			this.eat(',');
		}
		this.out.funcs.push({ ret, name, params, body: this.block() });
	}

	block() {
		this.need('{');
		const b = [];
		while (!this.eat('}')) b.push(this.stmt());
		return { s: 'blk', b };
	}
	stmt() {
		if (this.is('{')) return this.block();
		if (this.eat(';')) return { s: 'blk', b: [] };
		if (this.eat('if')) {
			this.need('(');
			const c = this.expr();
			this.need(')');
			const a = this.stmt();
			return { s: 'if', c, a, b: this.eat('else') ? this.stmt() : null };
		}
		if (this.eat('for')) {
			this.need('(');
			const init = this.is(';') ? (this.take(), null) : this.simple();
			const c = this.is(';') ? null : this.expr();
			this.need(';');
			const step = this.is(')') ? null : this.expr();
			this.need(')');
			return { s: 'for', init, c, step, body: this.stmt() };
		}
		if (this.eat('while')) {
			this.need('(');
			const c = this.expr();
			this.need(')');
			return { s: 'while', c, body: this.stmt() };
		}
		if (this.eat('return')) {
			const e = this.is(';') ? null : this.expr();
			this.need(';');
			return { s: 'ret', e };
		}
		if (this.eat('break')) { this.need(';'); return { s: 'brk' }; }
		if (this.eat('continue')) { this.need(';'); return { s: 'cnt' }; }
		return this.simple();
	}
	simple() {
		const isConst = this.eat('const');
		if (isConst || (this.isType() && this.t[this.i + 1]?.k === 'id')) {
			const type = this.take().v;
			const items = [];
			do {
				const name = this.take().v;
				const n = this.arraySuffix();
				items.push({ name, type: n === null ? type : { el: type, n }, init: this.eat('=') ? this.initializer() : null });
			} while (this.eat(','));
			this.need(';');
			return { s: 'decl', isConst, items };
		}
		const e = this.expr();
		this.need(';');
		return { s: 'exp', e };
	}
	initializer() {
		if (!this.eat('{')) return this.assign();
		const items = [];
		while (!this.eat('}')) { items.push(this.initializer()); this.eat(','); }
		return { n: 'arr', el: null, args: items };
	}
	expr() { return this.assign(); }
	assign() {
		const a = this.ternary();
		if (ASSIGN.has(this.v)) { const op = this.take().v; return { n: 'asg', op, a, b: this.assign() }; }
		return a;
	}
	ternary() {
		const c = this.binary(1);
		if (!this.eat('?')) return c;
		const a = this.assign();
		this.need(':');
		return { n: 'ter', c, a, b: this.assign() };
	}
	binary(p) {
		let a = this.unary();
		while (this.t[this.i]?.k === 'op' && PREC[this.v] >= p) {
			const op = this.take().v;
			a = { n: 'bin', op, a, b: this.binary(PREC[op] + 1) };
		}
		return a;
	}
	unary() {
		if (['-', '+', '!', '~'].includes(this.v)) { const op = this.take().v; return { n: 'un', op, a: this.unary() }; }
		if (['++', '--'].includes(this.v)) { const op = this.take().v; return { n: 'inc', op, a: this.unary() }; }
		return this.postfix();
	}
	args(close = ')') {
		const a = [];
		while (!this.eat(close)) { a.push(this.assign()); this.eat(','); }
		return a;
	}
	postfix() {
		let e;
		const t = this.take();
		if (t.v === '(') { e = this.expr(); this.need(')'); }
		else if (t.k === 'num') e = { n: 'num', v: t.v };
		else if (t.k === 'id' && this.is('[') && TYPES.has(t.v)) {
			this.arraySuffix();
			this.need('(');
			e = { n: 'arr', el: t.v, args: this.args() };
		} else if (t.k === 'id' && this.eat('(')) e = { n: 'call', f: t.v, args: this.args() };
		else if (t.k === 'id') e = { n: 'id', v: t.v };
		else throw new Error('expressão: ' + t.v);
		for (; ;) {
			if (this.eat('[')) { e = { n: 'idx', a: e, i: this.expr() }; this.need(']'); }
			else if (this.eat('.')) e = { n: 'mem', a: e, m: this.take().v };
			else if (['++', '--'].includes(this.v)) e = { n: 'inc', op: this.take().v, a: e };
			else return e;
		}
	}
}

// ---------------------------------------------------------------- o que cada função usa

function walk(x, visit) {
	if (Array.isArray(x)) { for (const y of x) walk(y, visit); return; }
	if (x === null || typeof x !== 'object') return;
	visit(x);
	for (const k in x) walk(x[k], visit);
}

/** As funções alcançadas a partir de `entries`, na ordem do arquivo, cada uma com os nomes que usa. */
export function reach(prog, entries) {
	const byName = new Map(prog.funcs.map((f) => [f.name, f]));
	const uses = new Map();
	const visit = (name) => {
		if (uses.has(name)) return uses.get(name);
		const mine = new Set();
		uses.set(name, mine);
		walk(byName.get(name).body, (n) => {
			if (n.n === 'id') mine.add(n.v);
			if (n.n === 'call' && byName.has(n.f)) for (const u of visit(n.f)) mine.add(u);
		});
		return mine;
	};
	for (const e of entries) {
		if (!byName.has(e)) throw new Error('função não encontrada: ' + e);
		visit(e);
	}
	return prog.funcs.filter((f) => uses.has(f.name)).map((f) => ({ ...f, uses: uses.get(f.name) }));
}

/** Os nomes das funções do arquivo que uma delas chama. */
export function calls(f, names) {
	const out = new Set();
	walk(f.body, (n) => { if (n.n === 'call' && !TYPES.has(n.f) && names.has(n.f)) out.add(n.f); });
	return [...out];
}

/** O nome com que uma função sai: com o prefixo do arquivo, para não se confundir com a de outro. */
export const named = (prefix, name) => (name.startsWith(prefix) ? name : prefix + name);

// ---------------------------------------------------------------- entrada

/** Lê um arquivo e devolve a árvore. `defines`: macros já definidas; `find(nome, de)`: acha um #include. */
export function parseFile(file, { defines = {}, find } = {}) {
	const macros = new Map(Object.entries(defines).map(([k, v]) => [k, { params: null, body: lex(String(v)) }]));
	const lines = [];
	gather(file, macros, lines, find ?? ((name, from) => path.join(path.dirname(from), name)));
	return new Parser(expand(lex(lines.join('\n')), macros)).program();
}
