// Escreve em WGSL (WebGPU) a árvore lida pelo glsl.mjs. Dois usos:
//   kernel(prog)                  um módulo inteiro de cálculo, com as ligações (bindings) que ele declara
//   functions(prog, entry, opc)   uma função de desenho e as que ela chama; cada uniform vira parâmetro,
//                                 porque o wgslFn do three.js não enxerga variáveis de fora da função.
//                                 `freeze` troca um uniform por um valor fixo.
import { calls, named, TYPES, reach } from './glsl.mjs';

const RESERVED = new Set(`NULL Self abstract active alignas alignof as asm async attribute auto await become cast catch class
coherent common compile concept const_cast consteval constexpr crate debugger decltype delete demote do enum explicit export
extends extern external fallthrough filter final finally friend from get goto groupshared highp impl implements import inline
instanceof interface layout lowp macro match mediump meta mod module move mut mutable namespace new nil noexcept null nullptr of
operator package parent pass patch precise precision premerge priv protected pub public readonly ref regardless register require
resource restrict self set shared sizeof smooth snorm static std subroutine super target template this throw trait try type
typedef typename typeof union unless unorm unsafe unsized use using varying virtual volatile wgsl where with writeonly yield
alias case const_assert continuing default diagnostic enable fn let loop override requires var`.split(/\s+/));
export const rn = (n) => (RESERVED.has(n) ? n + '_' : n);

// ---------------------------------------------------------------- tipos

const FAM = { float: 'vec', int: 'ivec', uint: 'uvec', bool: 'bvec' };
const SCALAR = { vec: 'float', ivec: 'int', uvec: 'uint', bvec: 'bool' };
const isMat = (t) => t === 'mat3' || t === 'mat4';
const dim = (t) => (typeof t === 'string' && /vec\d$/.test(t) ? Number(t.at(-1)) : 1);
const base = (t) => (dim(t) > 1 ? SCALAR[t.slice(0, -1)] : t);
const make = (b, n) => (n === 1 ? b : FAM[b] + n);
const RANK = { bool: 0, int: 1, uint: 2, float: 3 };
const W = { float: 'f32', int: 'i32', uint: 'u32', bool: 'bool', mat3: 'mat3x3<f32>', mat4: 'mat4x4<f32>' };
export const wt = (t) => (typeof t === 'object' ? (t.n ? `array<${wt(t.el)}, ${t.n}>` : `array<${wt(t.el)}>`) : dim(t) > 1 ? `vec${dim(t)}<${W[base(t)]}>` : W[t] ?? t);
const texDim = (t) => (/3D/.test(t) ? '3d' : /Array/.test(t) ? '2d_array' : '2d');

// O WebGPU básico não grava em texturas de 16 bits com um ou dois canais: elas viram de quatro.
const IMG = { rgba16f: 'rgba16float', rgba8: 'rgba8unorm', r32f: 'r32float', rg16f: 'rgba16float', r16f: 'rgba16float', rgba32f: 'rgba32float' };
const FINE = { dFdxFine: 'dpdxFine', dFdyFine: 'dpdyFine', dFdx: 'dpdx', dFdy: 'dpdy' };
const SAME = new Set('dFdxFine dFdyFine dFdx dFdy abs sign floor ceil fract sqrt exp log exp2 log2 sin cos tan asin acos normalize trunc round'.split(' '));
const SPLAT = new Set('min max clamp pow step smoothstep atan mod reflect'.split(' '));
const CMP = { lessThan: '<', lessThanEqual: '<=', greaterThan: '>', greaterThanEqual: '>=', equal: '==', notEqual: '!=' };
const BUILTIN = ['gl_GlobalInvocationID', 'gl_LocalInvocationID', 'gl_WorkGroupID'];

// Uma expressão feita só de números e construtores: o `const` do WGSL não aceita outra coisa.
const literal = (x) => (Array.isArray(x) ? x.every(literal) : x === null || typeof x !== 'object' || (x.n !== 'id' && (x.n !== 'call' || TYPES.has(x.f)) && Object.values(x).every(literal)));

class Emitter {
	constructor(prog, funcs, { prefix = '', freeze = {}, inline = false } = {}) {
		this.p = prog;
		// numa função de desenho não há onde declarar constantes: o valor entra no lugar do nome
		this.inline = new Map(inline ? prog.globals.filter((g) => g.space === 'const' && typeof g.type === 'string').map((g) => [g.name, g]) : []);
		this.freeze = freeze;
		this.live = funcs;
		this.prefix = prefix;
		this.structs = new Map(prog.structs.map((s) => [s.name, s.members]));
		for (const b of prog.blocks) this.structs.set(b.struct, b.members);
		this.funcs = new Map(funcs.map((f) => [f.name, f]));
		this.res = new Map(prog.res.map((r) => [r.name, r]));
		this.uniforms = new Map(prog.uniforms.map((u) => [u.name, u]));
		for (const u of prog.uniforms) if (/^sampler/.test(u.type)) this.res.set(u.name, { name: u.name, type: u.type, uniform: true });
		this.scopes = [new Map()];
		for (const b of prog.blocks) this.scopes[0].set(b.name, { t: b.struct });
		for (const g of prog.globals) this.scopes[0].set(g.name, { t: g.type });
		for (const u of prog.uniforms) if (!/^sampler/.test(u.type)) this.scopes[0].set(u.name, { t: u.type });
		for (const n of BUILTIN) this.scopes[0].set(n, { t: 'uvec3' });
		this.samplers = new Set();
		this.used = new Set();
		this.tmp = 0;
	}
	look(n) {
		for (let i = this.scopes.length - 1; i >= 0; i--) if (this.scopes[i].has(n)) return this.scopes[i].get(n);
		throw new Error('nome desconhecido: ' + n);
	}
	conv(e, t) {
		if (typeof t === 'object' || e.t === t) return e.c;
		if (isMat(t) || isMat(e.t)) throw new Error(`conversão de ${e.t} para ${t}`);
		if (dim(e.t) === 1 && dim(t) === 1) return e.lit && t === 'float' ? e.c + '.0' : e.lit && t === 'uint' ? e.c + 'u' : `${W[t]}(${e.c})`;
		if (dim(e.t) === 1) return `${wt(t)}(${this.conv(e, base(t))})`;
		if (dim(e.t) > dim(t)) return this.conv({ c: `(${e.c}).${'xyzw'.slice(0, dim(t))}`, t: make(base(e.t), dim(t)) }, t);
		return `${wt(t)}(${e.c})`;
	}
	coords(node) {
		// sampler2DArray / image2DArray: vec3(uv, camada)
		if (node.n === 'call' && /^i?vec3$/.test(node.f) && node.args.length === 2) {
			const uv = this.ex(node.args[0]);
			return [this.conv(uv, node.f === 'vec3' ? 'vec2' : 'ivec2'), this.conv(this.ex(node.args[1]), 'int')];
		}
		const e = this.ex(node);
		return [`(${e.c}).xy`, base(e.t) === 'float' ? `i32(round((${e.c}).z))` : `(${e.c}).z`];
	}

	ex(n) {
		switch (n.n) {
			case 'num': {
				let v = n.v.replace(/[fF]$/, '');
				if (/^0[xX]/.test(n.v)) return { c: n.v.toLowerCase(), t: /[uU]$/.test(n.v) ? 'uint' : 'int', lit: !/[uU]$/.test(n.v) };
				if (/[uU]$/.test(v)) return { c: v.toLowerCase(), t: 'uint' };
				if (/[.eE]/.test(v)) {
					if (/\.$/.test(v)) v += '0';
					return { c: v, t: 'float' };
				}
				return { c: v, t: 'int', lit: true };
			}
			case 'id': {
				if (n.v === 'true' || n.v === 'false') return { c: n.v, t: 'bool' };
				if (this.inline.has(n.v)) {
					const g = this.inline.get(n.v);
					return { c: this.conv(this.ex(g.init), g.type), t: g.type };
				}
				if (n.v in this.freeze) return { c: String(this.freeze[n.v]), t: typeof this.freeze[n.v] === 'boolean' ? 'bool' : 'float' };
				const s = this.look(n.v);
				this.used.add(n.v);
				return { c: s.ptr ? `(*${rn(n.v)})` : rn(n.v), t: s.t };
			}
			case 'mem': {
				const a = this.ex(n.a);
				if (this.structs.has(a.t)) return { c: `${a.c}.${rn(n.m)}`, t: this.structs.get(a.t).find((m) => m.name === n.m).type };
				const m = n.m.replace(/[rstg]/g, (x) => ({ r: 'x', g: 'y', s: 'x', t: 'y' })[x]).replace(/[bp]/g, 'z').replace(/[aq]/g, 'w');
				return { c: `${a.c}.${m}`, t: make(base(a.t), m.length) };
			}
			case 'idx': {
				const a = this.ex(n.a);
				const i = this.ex(n.i);
				return { c: `${a.c}[${i.c}]`, t: typeof a.t === 'object' ? a.t.el : isMat(a.t) ? 'vec' + a.t.at(-1) : base(a.t) };
			}
			case 'un': {
				const a = this.ex(n.a);
				return { c: `${n.op === '+' ? '' : n.op}(${a.c})`, t: a.t };
			}
			case 'ter': {
				const c = this.ex(n.c);
				const a = this.ex(n.a);
				const b = this.ex(n.b);
				const t = RANK[base(a.t)] >= RANK[base(b.t)] ? a.t : b.t;
				return { c: `select(${this.conv(b, t)}, ${this.conv(a, t)}, ${c.c})`, t };
			}
			case 'bin': return this.bin(n.op, this.ex(n.a), this.ex(n.b));
			case 'call': return this.call(n);
			case 'arr': throw new Error('array fora de declaração');
			default: throw new Error('expressão sem suporte: ' + n.n);
		}
	}
	bin(op, a, b) {
		if (isMat(a.t) || isMat(b.t)) {
			if (op !== '*') throw new Error(`matriz ${op}`);
			return { c: `(${a.c} * ${b.c})`, t: isMat(a.t) ? (isMat(b.t) ? a.t : b.t) : a.t };
		}
		if (op === '&&' || op === '||') return { c: `(${a.c} ${op} ${b.c})`, t: 'bool' };
		if (op === '^^') return { c: `(${a.c} != ${b.c})`, t: 'bool' };
		if (op === '<<' || op === '>>') return { c: `(${a.c} ${op} ${dim(a.t) > 1 ? this.conv(b, make('uint', dim(a.t))) : this.conv(b, 'uint')})`, t: a.t };
		const s = RANK[base(a.t)] >= RANK[base(b.t)] ? base(a.t) : base(b.t);
		const d = Math.max(dim(a.t), dim(b.t));
		const A = this.conv(a, make(s, dim(a.t)));
		const B = this.conv(b, make(s, dim(b.t)));
		if (op === '==' || op === '!=') return { c: d > 1 ? `${op === '==' ? 'all' : 'any'}(${A} ${op} ${B})` : `(${A} ${op} ${B})`, t: 'bool' };
		if (['<', '>', '<=', '>='].includes(op)) return { c: `(${A} ${op} ${B})`, t: 'bool' };
		if (['&', '|', '^'].includes(op) && dim(a.t) !== dim(b.t)) return { c: `(${this.conv(a, make(s, d))} ${op} ${this.conv(b, make(s, d))})`, t: make(s, d) };
		return { c: `(${A} ${op} ${B})`, t: make(s, d) };
	}
	call(n) {
		const f = n.f;
		// texturas
		if (['textureLod', 'texelFetch', 'textureSize', 'imageLoad', 'imageStore', 'imageSize'].includes(f)) {
			const r = this.res.get(n.args[0].v);
			this.used.add(r.name);
			const name = rn(r.name);
			const layered = /2DArray$/.test(r.type);
			const flat = !layered && !/3D$/.test(r.type);
			if (f === 'textureSize' || f === 'imageSize') {
				if (layered) return { c: `vec3<i32>(vec2<i32>(textureDimensions(${name})), i32(textureNumLayers(${name})))`, t: 'ivec3' };
				return flat ? { c: `vec2<i32>(textureDimensions(${name}))`, t: 'ivec2' } : { c: `vec3<i32>(textureDimensions(${name}))`, t: 'ivec3' };
			}
			if (f === 'textureLod') {
				this.samplers.add(r.name);
				const lod = this.conv(this.ex(n.args[2]), 'float');
				if (layered) { const [uv, l] = this.coords(n.args[1]); return { c: `textureSampleLevel(${name}, ${name}_s, ${uv}, ${l}, ${lod})`, t: 'vec4' }; }
				return { c: `textureSampleLevel(${name}, ${name}_s, ${this.ex(n.args[1]).c}, ${lod})`, t: 'vec4' };
			}
			const at = layered ? this.coords(n.args[1]).join(', ') : this.ex(n.args[1]).c;
			if (f === 'texelFetch') return { c: `textureLoad(${name}, ${at}, 0)`, t: 'vec4' };
			if (f === 'imageLoad') return { c: `textureLoad(${name}, ${at})`, t: 'vec4' };
			return { c: `textureStore(${name}, ${at}, ${this.conv(this.ex(n.args[2]), 'vec4')})`, t: 'void' };
		}
		if (f === 'barrier') return { c: 'workgroupBarrier()', t: 'void' };
		// construtores
		if (TYPES.has(f)) {
			const a = n.args.map((x) => this.ex(x));
			if (isMat(f)) {
				if (f === 'mat3' && a.length === 1 && a[0].t === 'mat4') return { c: `mat3x3<f32>(${a[0].c}[0].xyz, ${a[0].c}[1].xyz, ${a[0].c}[2].xyz)`, t: f };
				if (a.length === 1) throw new Error('matriz a partir de um valor só');
				return { c: `${W[f]}(${a.map((x) => this.conv(x, make('float', dim(x.t)))).join(', ')})`, t: f };
			}
			if (a.length === 1) return { c: a[0].t === f ? a[0].c : this.conv(a[0], f), t: f };
			let room = dim(f);
			const parts = a.map((x) => {
				const k = Math.min(dim(x.t), room);
				room -= k;
				return this.conv(x, make(base(f), k));
			});
			return { c: `${wt(f)}(${parts.join(', ')})`, t: f };
		}
		// funções do arquivo
		const u = this.funcs.get(f);
		if (u) {
			const a = u.params.map((p, i) => (p.dir === 'in' ? this.conv(this.ex(n.args[i]), p.type) : `&${this.ex(n.args[i]).c}`));
			for (const x of this.passed(u)) {
				a.push(rn(x.name));
				if (x.sampler) a.push(`${rn(x.name)}_s`);
			}
			return { c: `${rn(named(this.prefix, f))}(${a.join(', ')})`, t: u.ret };
		}
		// funções da linguagem
		const a = n.args.map((x) => this.ex(x));
		if (CMP[f]) {
			const s = RANK[base(a[0].t)] >= RANK[base(a[1].t)] ? a[0].t : a[1].t;
			return { c: `(${this.conv(a[0], s)} ${CMP[f]} ${this.conv(a[1], s)})`, t: make('bool', dim(s)) };
		}
		if (f === 'any' || f === 'all') return { c: `${f}(${a[0].c})`, t: 'bool' };
		if (f === 'transpose') return { c: `transpose(${a[0].c})`, t: a[0].t };
		const d = Math.max(...a.map((x) => dim(x.t)));
		const s = a.map((x) => base(x.t)).reduce((p, q) => (RANK[p] >= RANK[q] ? p : q));
		const isInt = s === 'int' || s === 'uint';
		const num = isInt && ['abs', 'min', 'max', 'clamp', 'sign'].includes(f) ? s : 'float';
		if (SAME.has(f)) return { c: `${FINE[f] ?? f}(${this.conv(a[0], make(num, d))})`, t: make(num, d) };
		if (f === 'mod') { const [x, y] = a.map((q) => this.conv(q, make('float', d))); return { c: `(${x} - ${y} * floor(${x} / ${y}))`, t: make('float', d) }; }
		if (SPLAT.has(f)) return { c: `${f === 'atan' && a.length === 2 ? 'atan2' : f}(${a.map((x) => this.conv(x, make(num, d))).join(', ')})`, t: make(num, d) };
		if (f === 'mix') {
			if (base(a[2].t) === 'bool') return { c: `select(${this.conv(a[0], a[1].t)}, ${a[1].c}, ${a[2].c})`, t: a[1].t };
			return { c: `mix(${this.conv(a[0], make('float', d))}, ${this.conv(a[1], make('float', d))}, ${this.conv(a[2], make('float', dim(a[2].t)))})`, t: make('float', d) };
		}
		if (f === 'dot' || f === 'distance') return { c: `${f}(${a.map((x) => this.conv(x, make('float', d))).join(', ')})`, t: 'float' };
		if (f === 'length') return { c: `length(${this.conv(a[0], make('float', d))})`, t: 'float' };
		if (f === 'cross') return { c: `cross(${a[0].c}, ${a[1].c})`, t: 'vec3' };
		if (f === 'inversesqrt') return { c: `inverseSqrt(${a[0].c})`, t: a[0].t };
		throw new Error('função sem suporte: ' + f);
	}

	arr(init, type) {
		return `${wt(type)}(${init.args.map((x) => this.conv(this.ex(x), type.el)).join(', ')})`;
	}
	assignTo(n) {
		const a = this.ex(n.a);
		const b = this.ex(n.b);
		const op = n.op;
		if (n.a.n === 'mem' && dim(a.t) > 1 && !this.structs.has(this.ex(n.a.a).t)) {
			// WGSL não atribui a mais de um componente de uma vez
			const o = this.ex(n.a.a).c;
			const m = a.c.slice(a.c.lastIndexOf('.') + 1);
			const t = `t_${this.tmp++}`;
			const v = op === '=' ? this.conv(b, a.t) : this.bin(op.slice(0, -1), a, b).c;
			return `let ${t} = ${v}; ${[...m].map((x, i) => `${o}.${x} = ${t}.${'xyzw'[i]};`).join(' ')}`;
		}
		if (op === '=') return `${a.c} = ${this.conv(b, a.t)};`;
		if (op === '<<=' || op === '>>=') return `${a.c} ${op} ${this.conv(b, 'uint')};`;
		return `${a.c} ${op} ${dim(b.t) === 1 && dim(a.t) > 1 ? this.conv(b, base(a.t)) : this.conv(b, a.t)};`;
	}
	action(e) {
		if (e.n === 'asg') return this.assignTo(e);
		if (e.n === 'inc') return `${this.ex(e.a).c}${e.op};`;
		const x = this.ex(e);
		return x.t === 'void' ? `${x.c};` : `_ = ${x.c};`;
	}
	st(s, pad) {
		const p = pad + '\t';
		switch (s.s) {
			case 'blk': {
				this.scopes.push(new Map());
				const b = s.b.map((x) => p + this.st(x, p)).join('\n');
				this.scopes.pop();
				return `{\n${b}\n${pad}}`;
			}
			case 'decl': return s.items.map((d) => this.decl(d, s.isConst)).join(' ');
			case 'exp': return this.action(s.e);
			case 'if': return `if (${this.ex(s.c).c}) ${this.body(s.a, pad)}${s.b ? ` else ${s.b.s === 'if' ? this.st(s.b, pad) : this.body(s.b, pad)}` : ''}`;
			case 'for': {
				this.scopes.push(new Map());
				const init = s.init ? (s.init.s === 'decl' ? s.init.items.map((d) => this.decl(d, false)).join(' ') : this.action(s.init.e)) : ';';
				const c = s.c ? this.ex(s.c).c : '';
				const step = s.step ? this.action(s.step).replace(/;$/, '') : '';
				const r = `for (${init} ${c}; ${step}) ${this.body(s.body, pad)}`;
				this.scopes.pop();
				return r;
			}
			case 'while': return `while (${this.ex(s.c).c}) ${this.body(s.body, pad)}`;
			case 'ret': return s.e ? `return ${this.conv(this.ex(s.e), this.ret)};` : 'return;';
			case 'brk': return 'break;';
			case 'cnt': return 'continue;';
			default: throw new Error('comando: ' + s.s);
		}
	}
	body(s, pad) { return this.st(s.s === 'blk' ? s : { s: 'blk', b: [s] }, pad); }
	decl(d, isConst) {
		const init = d.init ? (d.init.n === 'arr' ? this.arr(d.init, d.type) : this.conv(this.ex(d.init), d.type)) : null;
		this.scopes.at(-1).set(d.name, { t: d.type });
		return `${isConst ? (literal(d.init) ? 'const' : 'let') : 'var'} ${rn(d.name)}: ${wt(d.type)}${init ? ` = ${init}` : ''};`;
	}

	// Os uniforms que uma função recebe por parâmetro, na ordem em que o arquivo os declara.
	passed(f) {
		return this.p.uniforms.filter((u) => f.uses.has(u.name) && !(u.name in this.freeze)).map((u) => ({ ...u, sampler: /^sampler/.test(u.type) && this.needsSampler(f, u.name) }));
	}
	// A função (ou alguma que ela chama) lê a textura com filtro?
	needsSampler(f, name) {
		this.filtered ??= new Map();
		const key = f.name + '|' + name;
		if (this.filtered.has(key)) return this.filtered.get(key);
		this.filtered.set(key, false);
		let yes = false;
		const visit = (x) => {
			if (Array.isArray(x)) { x.forEach(visit); return; }
			if (x === null || typeof x !== 'object') return;
			if (x.n === 'call') {
				if (x.f === 'textureLod' && x.args[0].v === name) yes = true;
				else if (this.funcs.has(x.f) && this.funcs.get(x.f).uses.has(name) && this.needsSampler(this.funcs.get(x.f), name)) yes = true;
			}
			for (const k in x) visit(x[k]);
		};
		visit(f.body);
		this.filtered.set(key, yes);
		return yes;
	}

	func(f) {
		this.scopes.push(new Map());
		this.ret = f.ret;
		// só copia os parâmetros que a função muda: em WGSL eles são constantes
		const written = new Set();
		const visit = (x) => {
			if (Array.isArray(x)) { x.forEach(visit); return; }
			if (x === null || typeof x !== 'object') return;
			if (x.n === 'asg' || x.n === 'inc') { let a = x.a; while (a.n !== 'id') a = a.a; written.add(a.v); }
			if (x.n === 'call' && this.funcs.has(x.f)) this.funcs.get(x.f).params.forEach((p, i) => { if (p.dir !== 'in') { let a = x.args[i]; while (a.n !== 'id') a = a.a; written.add(a.v); } });
			for (const k in x) visit(x[k]);
		};
		visit(f.body);
		for (const q of f.params) this.scopes.at(-1).set(q.name, { t: q.type, ptr: q.dir !== 'in' });
		const name = (q) => (q.dir === 'in' && written.has(q.name) ? `${rn(q.name)}_in` : rn(q.name));
		const params = f.params.map((q) => (q.dir === 'in' ? `${name(q)}: ${wt(q.type)}` : `${rn(q.name)}: ptr<function, ${wt(q.type)}>`));
		for (const u of this.passed(f)) {
			if (/^sampler/.test(u.type)) {
				params.push(`${rn(u.name)}: texture_${texDim(u.type)}<f32>`);
				if (u.sampler) params.push(`${rn(u.name)}_s: sampler`);
			} else params.push(`${rn(u.name)}: ${wt(u.type)}`);
		}
		const copies = f.params.filter((q) => q.dir === 'in' && written.has(q.name)).map((q) => `\n\tvar ${rn(q.name)} = ${rn(q.name)}_in;`).join('');
		const body = this.st(f.body, '').slice(1);
		this.scopes.pop();
		return { params, names: f.params.map(name), code: `fn ${rn(named(this.prefix, f.name))}(${params.join(', ')})${f.ret === 'void' ? '' : ` -> ${wt(f.ret)}`} {${copies}${body}` };
	}

	global(g) {
		const init = g.init ? ` = ${g.init.n === 'arr' ? this.arr(g.init, g.type) : this.conv(this.ex(g.init), g.type)}` : '';
		return g.space === 'const' ? `const ${rn(this.prefix + g.name)}: ${wt(g.type)}${init};` : `var<${g.space}> ${rn(g.name)}: ${wt(g.type)}${init};`;
	}

	module() {
		const p = this.p;
		const funcs = this.live.map((f) => {
			if (f.name !== 'main') return this.func(f).code;
			this.scopes.push(new Map());
			this.ret = 'void';
			const body = this.st(f.body, '').slice(1);
			this.scopes.pop();
			const ids = { gl_GlobalInvocationID: ['global_invocation_id', 'gid'], gl_LocalInvocationID: ['local_invocation_id', 'lid'], gl_WorkGroupID: ['workgroup_id', 'wid'] };
			const mine = BUILTIN.filter((b) => this.live.some((x) => x.uses.has(b)));
			return `@compute @workgroup_size(${p.local.join(', ')})\nfn main(${mine.map((b) => `@builtin(${ids[b][0]}) ${ids[b][1]}: vec3<u32>`).join(', ')}) {\n\t${mine.map((b) => `${b} = ${ids[b][1]};`).join(' ')}${body}`;
		});
		const head = [];
		const bindings = [];
		for (const s of p.structs) head.push(`struct ${s.name} {\n${s.members.map((m) => `\t${rn(m.name)}: ${wt(m.type)},`).join('\n')}\n}`);
		for (const b of p.blocks) {
			if (!this.used.has(b.name)) continue;
			head.push(`struct ${b.struct} {\n${b.members.map((m) => `\t${rn(m.name)}: ${wt(m.type)},`).join('\n')}\n}`);
			const space = b.space === 'uniform' || b.space === 'push' ? 'uniform' : `storage, ${b.space}`;
			head.push(`@group(${b.space === 'push' ? 1 : 0}) @binding(${b.binding}) var<${space}> ${b.name}: ${b.struct};`);
			bindings.push({ group: b.space === 'push' ? 1 : 0, binding: b.binding, kind: b.space });
		}
		for (const r of p.res) {
			if (!this.used.has(r.name)) continue;
			const n = rn(r.name);
			const d = texDim(r.type);
			if (/^sampler/.test(r.type)) {
				head.push(`@group(0) @binding(${r.binding}) var ${n}: texture_${d}<f32>;`);
				if (this.samplers.has(r.name)) head.push(`@group(0) @binding(${100 + r.binding}) var ${n}_s: sampler;`);
				bindings.push({ group: 0, binding: r.binding, kind: 'texture', dim: d, ...(this.samplers.has(r.name) ? { sampler: true } : {}) });
			} else {
				head.push(`@group(0) @binding(${r.binding}) var ${n}: texture_storage_${d}<${IMG[r.fmt]}, ${r.access}>;`);
				bindings.push({ group: 0, binding: r.binding, kind: 'image', dim: d, format: IMG[r.fmt], access: r.access });
			}
		}
		for (const n of BUILTIN) if (this.live.some((f) => f.uses.has(n))) head.push(`var<private> ${n}: vec3<u32>;`);
		for (const g of p.globals) if (this.live.some((f) => f.uses.has(g.name))) head.push(this.global(g));
		return { code: head.join('\n') + '\n\n' + funcs.join('\n\n') + '\n', bindings };
	}
}

/** Um kernel de cálculo inteiro: { code, bindings }. */
export function kernel(prog) {
	return new Emitter(prog, reach(prog, ['main'])).module();
}

/**
 * Uma função de desenho. `args`: o que ela recebe, na ordem, com o tipo do GLSL. `code`: ela e as que
 * chama, { nome: { code, calls } }.
 */
export function functions(prog, entry, { prefix = '', freeze = {} } = {}) {
	const live = reach(prog, [entry]);
	if (live.some((f) => prog.globals.some((g) => g.space !== 'const' && f.uses.has(g.name)))) throw new Error(entry + ': variável global numa função de desenho');
	const e = new Emitter(prog, live, { prefix, freeze, inline: true });
	const code = Object.fromEntries(live.map((f) => [named(prefix, f.name), { code: e.func(f).code, calls: calls(f, e.funcs).map((n) => named(prefix, n)) }]));
	const main = live.find((f) => f.name === entry);
	const args = main.params.map((q) => ({ name: q.name, type: q.type }));
	for (const u of e.passed(main)) args.push({ name: u.name, type: u.type, uniform: true, ...(u.sampler ? { sampler: true } : {}) });
	return { name: named(prefix, entry), code, args, returns: main.ret };
}
