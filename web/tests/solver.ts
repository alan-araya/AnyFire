// Repete no navegador os passos gravados pelo Godot (godot/tools/cross/medir.gd) e compara o gás.
import { CardSim } from '../anyfire/src/core/cards.js';
import { Gpu } from '../anyfire/src/core/gpu.js';
import { Volume } from '../anyfire/src/core/volume.js';
import { VOLUME } from '../anyfire/src/generated/layout.js';

interface Info { case: string; steps: number; early: number; cells: number[]; param_bytes: number; iterations: number; card: boolean; layer?: number; gpu_ms: number }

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

/** Um caso contra o Godot: no começo, célula a célula; no fim, nos totais. */
async function run(name: string) {
	const { gpu, errors } = await ready;
	const info = JSON.parse(new TextDecoder().decode(await load(name, 'info.json'))) as Info;
	const params = new Float32Array(await load(name, 'params.bin'));
	const [a, b] = await play(gpu, info, params, [info.early || info.steps, info.steps]);
	const early = info.early ? compare(new Uint16Array(await load(name, 'gas_early.bin')), a!) : null;
	const end = compare(new Uint16Array(await load(name, 'gas.bin')), b ?? a!);
	return { steps: info.steps, early, end, errors: [...new Set(errors)].slice(0, 3) };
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
Object.assign(window, { run, chaos, gpuName: () => ready.then((r) => r.name) });
