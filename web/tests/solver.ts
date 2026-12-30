// Repete no navegador os passos gravados pelo Godot (godot/tools/cross/medir.gd) e compara o gás.
import { type BurnGrid, BurnSim } from '../anyfire/src/core/burn.js';
import { CardSim } from '../anyfire/src/core/cards.js';
import { Gpu } from '../anyfire/src/core/gpu.js';
import { SparkPool } from '../anyfire/src/core/sparks.js';
import { CpuSparks } from '../anyfire/src/core/sparks-cpu.js';
import { Volume } from '../anyfire/src/core/volume.js';
import { BURN, SPARKS, VOLUME } from '../anyfire/src/generated/layout.js';

interface Info { case: string; steps: number; early: number; cells: number[]; param_bytes: number; iterations: number; card: boolean; layer?: number; gpu_ms: number;
	burn?: { cells: number[]; frames: number[]; fire_from: number } }

const half = (h: number) => {
	const s = h & 0x8000 ? -1 : 1;
	const e = (h >> 10) & 31;
	const f = h & 1023;
	return e === 0 ? s * f * 2 ** -24 : e === 31 ? NaN : s * (1 + f / 1024) * 2 ** (e - 15);
};
const TABLE = new Float32Array(65536).map((_, i) => half(i));

const load = async (name: string, file: string) => {
	const r = await fetch(`/@fs/${__CASES__}/${name}/${file}`);
	if (!r.ok) throw new Error(`${name}/${file}: ${r.status}`);
	return r.arrayBuffer();
};

async function readTexture(gpu: Gpu, t: GPUTexture, layer = 0): Promise<Uint16Array> {
	const [w, h, d] = [t.width, t.height, t.dimension === '3d' ? t.depthOrArrayLayers : 1];
	const row = Math.ceil((w * 8) / 256) * 256;
	const buffer = gpu.device.createBuffer({ size: row * h * d, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
	gpu.commands().copyTextureToBuffer({ texture: t, origin: [0, 0, layer] }, { buffer, bytesPerRow: row, rowsPerImage: h }, [w, h, d]);
	gpu.submit();
	await buffer.mapAsync(GPUMapMode.READ);
	const all = new Uint8Array(buffer.getMappedRange());
	const out = new Uint8Array(w * 8 * h * d);
	for (let k = 0; k < h * d; k++) out.set(all.subarray(k * row, k * row + w * 8), k * w * 8);
	buffer.destroy();
	return new Uint16Array(out.buffer);
}

/** Diferença do calor e da fuligem totais e correlação da temperatura, célula a célula. */
function compare(a: Uint16Array, b: Uint16Array) {
	const s = { heat: [0, 0], soot: [0, 0] };
	let ab = 0;
	let a2 = 0;
	let b2 = 0;
	for (let i = 0; i < a.length; i += 4) {
		// (na coluna de fumaça não há calor: o que se compara é a fuligem)
		const ta = TABLE[a[i + 1]!]! + TABLE[a[i]!]! * 0.25;
		const tb = TABLE[b[i + 1]!]! + TABLE[b[i]!]! * 0.25;
		s.heat[0]! += TABLE[a[i + 1]!]!; s.heat[1]! += TABLE[b[i + 1]!]!;
		s.soot[0]! += TABLE[a[i]!]!; s.soot[1]! += TABLE[b[i]!]!;
		ab += ta * tb; a2 += ta * ta; b2 += tb * tb;
	}
	const off = (x: number[]) => (x[0]! < 1 ? 0 : (x[1]! / x[0]! - 1) * 100);
	return { heat: off(s.heat), soot: off(s.soot), correlation: ab / Math.sqrt(a2 * b2) };
}

async function start() {
	const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
	if (!adapter) throw new Error('sem WebGPU');
	const device = await adapter.requestDevice({ requiredFeatures: adapter.features.has('timestamp-query') ? ['timestamp-query'] : [] });
	const errors: string[] = [];
	device.addEventListener('uncapturederror', (e) => errors.push((e as GPUUncapturedErrorEvent).error.message));
	const gpu = new Gpu(device);
	return { gpu, errors, name: adapter.info.description || `${adapter.info.vendor} ${adapter.info.architecture}` };
}
const ready = start();

/** Roda os passos gravados; `at` recebe o gás em cada instante pedido. */
async function play(gpu: Gpu, info: Info, params: Float32Array, stops: number[]) {
	const floats = info.param_bytes / 4;
	if (info.card) return playCard(gpu, info, params, stops);
	const v = new Volume(gpu, info.cells as [number, number, number]);
	const out: Uint16Array[] = [];
	for (let i = 0; i < info.steps; i++) {
		v.step(params.subarray(i * floats, (i + 1) * floats), { iterations: info.iterations, last: i === info.steps - 1, sun: false, slabs: 0, field: null });
		if (stops.includes(i + 1)) out.push(await readTexture(gpu, v.gas));
	}
	v.dispose();
	return out;
}

/** O mesmo com um fogo 2D, que é uma camada de uma textura. */
async function playCard(gpu: Gpu, info: Info, params: Float32Array, stops: number[]) {
	const floats = info.param_bytes / 4;
	const layer = info.layer ?? 0;
	const sim = new CardSim(gpu, info.cells as [number, number]);
	const data = new Float32Array((layer + 1) * floats);
	const out: Uint16Array[] = [];
	for (let i = 0; i < info.steps; i++) {
		data.set(params.subarray(i * floats, (i + 1) * floats), layer * floats);
		sim.step(data, layer + 1, 1, i === 0 ? [layer] : [], info.iterations, 8, () => {});
		gpu.submit();
		if (stops.includes(i + 1)) out.push(await readTexture(gpu, sim.gas!, layer));
	}
	sim.dispose();
	return out;
}

/** Um objeto queimando: a queima e as chamas, que dependem uma da outra, na ordem em que o Godot as rodou. */
async function runBurn(gpu: Gpu, name: string, info: Info, params: Float32Array) {
	const { cells, frames, fire_from } = info.burn!;
	const floats = info.param_bytes / 4;
	const burn = new Float32Array(await load(name, 'burn_params.bin'));
	const stride = burn.length / frames.length;      // (o bloco do Godot tem uma sobra no fim)
	const sim = new BurnSim(gpu, { cells, surface: new Uint8Array(await load(name, 'surface.bin')) } as unknown as BurnGrid);
	const v = new Volume(gpu, info.cells as [number, number, number]);
	let early: Uint16Array | null = null;
	let b = 0;
	let n = 0;
	for (let frame = 0; n < info.steps; frame++) {
		if (frames[b] === frame) {
			const p = burn.subarray(b * stride, b * stride + BURN.floats);
			sim.step(p, [p[BURN.flags]! > 0.5 ? v.gas : null, null, null], () => {});
			b++;
		}
		if (frame >= fire_from) {
			v.step(params.subarray(n * floats, (n + 1) * floats), { iterations: info.iterations, last: true, sun: false, slabs: 0, field: sim.field });
			n++;
		}
		gpu.submit();
		if (n === info.early) early ??= await readTexture(gpu, v.gas);
	}
	const field = await readTexture(gpu, sim.field);
	const gas = await readTexture(gpu, v.gas);
	sim.dispose();
	v.dispose();
	// (r calor, g em chamas, b consumido): o campo entra na mesma conta, com o calor no lugar da temperatura
	const swap = (x: Uint16Array) => { const o = x.slice(); for (let i = 0; i < o.length; i += 4) { o[i] = x[i + 2]!; o[i + 1] = x[i]!; } return o; };
	return { early, gas, field: compare(swap(new Uint16Array(await load(name, 'burn_field.bin'))), swap(field)) };
}

/** Um caso contra o Godot: no começo, célula a célula; no fim, nos totais. */
async function run(name: string) {
	const { gpu, errors } = await ready;
	const info = JSON.parse(new TextDecoder().decode(await load(name, 'info.json'))) as Info;
	const params = new Float32Array(await load(name, 'params.bin'));
	let field = null;
	let [a, b]: (Uint16Array | undefined)[] = [];
	if (info.burn) {
		const r = await runBurn(gpu, name, info, params);
		field = r.field;
		[a, b] = [r.early ?? undefined, r.gas];
	} else [a, b] = await play(gpu, info, params, [info.early || info.steps, info.steps]);
	const early = info.early ? compare(new Uint16Array(await load(name, 'gas_early.bin')), a!) : null;
	const end = compare(new Uint16Array(await load(name, 'gas.bin')), b ?? a!);
	return { steps: info.steps, early, end, field, errors: [...new Set(errors)].slice(0, 3) };
}

/** O solver contra ele mesmo, com a força do emissor mudada em um milionésimo: quanto do que muda é caos. */
async function chaos(name: string) {
	const { gpu } = await ready;
	const info = JSON.parse(new TextDecoder().decode(await load(name, 'info.json'))) as Info;
	const params = new Float32Array(await load(name, 'params.bin'));
	const nudged = params.slice();
	for (let i = 0; i < info.steps; i++) nudged[i * (info.param_bytes / 4) + VOLUME.emGas]! *= 1.000001;
	const [a] = await play(gpu, info, params, [info.steps]);
	const [b] = await play(gpu, info, nudged, [info.steps]);
	return compare(a!, b!);
}

declare const __CASES__: string;
/** As mesmas faíscas pela GPU e pela CPU (o modo sem WebGPU), por `seconds`: a maior distância entre as duas, em metros. */
async function sparks(gpu: Gpu, seconds: number) {
	const [pool, cpu] = [new SparkPool(gpu), new CpuSparks()];
	const count = 200;
	const [a, b] = [pool.take(count)!, cpu.take(count)!];
	const S = SPARKS;
	const p = new Float32Array(S.floats);
	const dt = 1 / 60;
	const life = 1.4;
	let phase = 0;
	let cycle = 77;
	for (let i = 0; i < seconds * 60; i++) {
		const was = phase;
		phase += dt / life;
		if (phase >= 1) { phase %= 1; cycle++; }
		p.set([dt, i * dt, was, phase, count, 0, cycle, 0, 0.8, i % 2, 0.1, life, 1.3, i > 60 ? 2 : 0.2, 0.7, 0.3, 0.2, 0.05, 0.15, 0, 0.4, 1.1, -0.2, 0.02, 0.6, 0, -0.3, 0.2], 0);
		p.set([1, 0, 0, 2, 0, 1, 0, 0.5, 0, 0, 1, -1], S.frameX);
		for (let k = 0; k < 8; k++) p.set([k, k * 0.5, k * 0.1, 0], S.colors + k * 4);
		pool.run(a, p, null);
		cpu.run(b, p);
		gpu.submit();
	}
	const [w, h] = [pool.picture.width, 1];
	const buffer = gpu.device.createBuffer({ size: w * 16 * h, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
	gpu.commands().copyTextureToBuffer({ texture: pool.picture }, { buffer, bytesPerRow: w * 16 }, [w, h]);
	gpu.submit();
	await buffer.mapAsync(GPUMapMode.READ);
	const seen = new Float32Array(buffer.getMappedRange().slice(0));
	buffer.destroy();
	let worst = 0;
	let alive = 0;
	let other = 0;
	for (let i = 0; i < count; i++) {
		const [q, r] = [seen.subarray(i * 16, i * 16 + 12), cpu.picture.subarray(i * 16, i * 16 + 12)];
		if (q[3]! > 0 !== r[3]! > 0) { other++; continue; }
		if (q[3]! <= 0) continue;
		alive++;
		for (let k = 0; k < 11; k++) worst = Math.max(worst, Math.abs(q[k]! - r[k]!));
	}
	pool.dispose();
	return { alive, other, worst };
}

Object.assign(window, {
	async sparks(seconds: number) { return sparks((await ready).gpu, seconds); }, run, chaos, gpuName: () => ready.then((r) => r.name) });
