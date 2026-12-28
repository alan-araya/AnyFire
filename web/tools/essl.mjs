// Escreve em GLSL ES 3.00 (WebGL 2) a árvore lida pelo glsl.mjs. Serve só às funções de desenho: sem
// WebGPU não há kernels. Como no WGSL, cada uniform vira parâmetro, na mesma ordem; uma textura é um
// parâmetro só, porque aqui o filtro vem junto com ela.
import { calls, named, TYPES, reach } from './glsl.mjs';

const RESERVED = new Set(`common partition active asm class union enum typedef template this resource goto inline noinline public static
extern external interface long short double half fixed unsigned superp input output hvec2 hvec3 hvec4 dvec2 dvec3 dvec4 fvec2 fvec3 fvec4
sampler3DRect filter sizeof cast namespace using sample patch buffer shared coherent volatile restrict readonly writeonly smooth flat
centroid invariant precise subroutine attribute varying uniform layout`.split(/\s+/));
const rn = (n) => (RESERVED.has(n) ? n + '_' : n);
const show = (v) => (typeof v === 'boolean' ? String(v) : Number.isInteger(v) ? v + '.0' : String(v));

class Emitter {
	constructor(prog, live, { prefix, freeze }) {
		this.p = prog;
		this.live = new Map(live.map((f) => [f.name, f]));
		this.prefix = prefix;
		this.freeze = freeze;
		this.inline = new Map(prog.globals.filter((g) => g.space === 'const' && typeof g.type === 'string').map((g) => [g.name, g]));
	}
	passed(f) {
		return this.p.uniforms.filter((u) => f.uses.has(u.name) && !(u.name in this.freeze));
	}

	ex(n) {
		switch (n.n) {
			case 'num': return n.v.replace(/U$/, 'u');
			case 'id':
				if (this.inline.has(n.v)) return `(${this.ex(this.inline.get(n.v).init)})`;
				return n.v in this.freeze ? show(this.freeze[n.v]) : rn(n.v);
			case 'mem': return `${this.ex(n.a)}.${n.m}`;
			case 'idx': return `${this.ex(n.a)}[${this.ex(n.i)}]`;
			case 'un': return `${n.op}(${this.ex(n.a)})`;
			case 'ter': return `(${this.ex(n.c)} ? ${this.ex(n.a)} : ${this.ex(n.b)})`;
			case 'bin': return `(${this.ex(n.a)} ${n.op} ${this.ex(n.b)})`;
			case 'asg': return `${this.ex(n.a)} ${n.op} ${this.ex(n.b)}`;
			case 'inc': return `${this.ex(n.a)}${n.op}`;
			case 'arr': return `${n.el}[](${n.args.map((x) => this.ex(x)).join(', ')})`;
			case 'call': {
				const args = n.args.map((x) => this.ex(x));
				const u = TYPES.has(n.f) ? null : this.live.get(n.f);
				if (u) args.push(...this.passed(u).map((x) => rn(x.name)));
				return `${u ? named(this.prefix, n.f) : n.f}(${args.join(', ')})`;
			}
			default: throw new Error('expressão sem suporte: ' + n.n);
		}
	}
	decl(s) {
		return s.items.map((d) => {
			const el = typeof d.type === 'object' ? d.type.el : d.type;
			const init = d.init?.n === 'arr' ? { ...d.init, el } : d.init;
			return `${s.isConst ? 'const ' : ''}${el} ${rn(d.name)}${typeof d.type === 'object' ? `[${d.type.n}]` : ''}${init ? ` = ${this.ex(init)}` : ''};`;
		}).join(' ');
	}
	st(s, pad) {
		const p = pad + '\t';
		const body = (x) => this.st(x.s === 'blk' ? x : { s: 'blk', b: [x] }, pad);
		switch (s.s) {
			case 'blk': return `{\n${s.b.map((x) => p + this.st(x, p)).join('\n')}\n${pad}}`;
			case 'decl': return this.decl(s);
			case 'exp': return this.ex(s.e) + ';';
			case 'if': return `if (${this.ex(s.c)}) ${body(s.a)}${s.b ? ` else ${s.b.s === 'if' ? this.st(s.b, pad) : body(s.b)}` : ''}`;
			case 'for': return `for (${s.init ? this.st(s.init, pad) : ';'} ${s.c ? this.ex(s.c) : ''}; ${s.step ? this.ex(s.step) : ''}) ${body(s.body)}`;
			case 'while': return `while (${this.ex(s.c)}) ${body(s.body)}`;
			case 'ret': return s.e ? `return ${this.ex(s.e)};` : 'return;';
			case 'brk': return 'break;';
			case 'cnt': return 'continue;';
			default: throw new Error('comando: ' + s.s);
		}
	}
	func(f) {
		const params = f.params.map((q) => `${q.dir === 'in' ? '' : q.dir + ' '}${q.type} ${rn(q.name)}`);
		for (const u of this.passed(f)) params.push(`${u.type} ${rn(u.name)}`);
		return `${f.ret} ${named(this.prefix, f.name)}(${params.join(', ')}) ${this.st(f.body, '')}`;
	}
}

/** Uma função de desenho e as que ela chama, como no wgsl.mjs: { nome: { code, calls } }. */
export function functions(prog, entry, { prefix = '', freeze = {} } = {}) {
	const live = reach(prog, [entry]);
	const e = new Emitter(prog, live, { prefix, freeze });
	return Object.fromEntries(live.map((f) => [named(prefix, f.name), { code: e.func(f), calls: calls(f, e.live).map((n) => named(prefix, n)) }]));
}
