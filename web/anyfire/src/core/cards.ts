// All the 2D fires in one simulation: each one is a layer of a texture array, so thirty torches
// cost one set of dispatches. It mirrors the GPU half of AnyFireCards of the Godot addon.

import { CARD } from '../generated/layout.js';
import { type Gpu, type Pass, type Resource } from './gpu.js';

const START = 8;
const GAS = 'rgba16float';
type Name = 'gas' | 'fwd' | 'next' | 'vel' | 'moved' | 'curl' | 'rhs' | 'prs';
const NAMES: Name[] = ['gas', 'fwd', 'next', 'vel', 'moved', 'curl', 'rhs', 'prs'];

export class CardSim {
	readonly gpu: Gpu;
	readonly size: readonly [number, number];
	/** Goes up when the textures are replaced by bigger ones. */
	version = 0;
	capacity = 0;

	private tex: Partial<Record<Name, GPUTexture>> = {};
	private params: GPUBuffer | null = null;
	private stats: GPUBuffer | null = null;
	private passes: Record<string, Pass> = {};
	private pending = false;
	private epoch = 0;

	constructor(gpu: Gpu, size: readonly [number, number]) {
		this.gpu = gpu;
		this.size = size;
	}

	/** What the picture is made from (null until the first step). */
	get gas(): GPUTexture | null {
		return this.tex.gas ?? null;
	}

	get megabytes(): number {
		return (this.size[0] * this.size[1] * this.capacity * (8 * 7 + 4)) / 1048576;
	}

	private grow(capacity: number): void {
		const { gpu } = this;
		const old = this.tex;
		const layers = this.capacity;
		this.tex = {};
		for (const n of NAMES) this.tex[n] = gpu.texture(this.size, n === 'prs' ? 'r32float' : GAS, 'card ' + n, capacity);
		// growing keeps the fires that are already burning
		if (old.gas) {
			for (const n of ['gas', 'vel', 'prs'] as const) gpu.commands().copyTextureToTexture({ texture: old[n]! }, { texture: this.tex[n]! }, [this.size[0], this.size[1], layers]);
			gpu.submit();
			for (const n of NAMES) old[n]!.destroy();
			this.params!.destroy();
			this.stats!.destroy();
		}
		this.params = gpu.storage(CARD.floats * capacity, 'card params');
		this.stats = gpu.storage(4 * capacity, 'card stats');
		this.capacity = capacity;
		const t = (n: Name) => gpu.tex(this.tex[n]!);
		const image = (n: Name): Resource => ({ texture: this.tex[n]! });
		const params: Resource = { buffer: this.params };
		const noise = gpu.wrap(gpu.noise);
		const g = (): [number, number, number] => [Math.ceil(this.size[0] / 8), Math.ceil(this.size[1] / 8), 1];
		this.passes = {
			forward: gpu.pass('card_forward', [params, t('gas'), t('vel'), image('fwd')], g()),
			react: gpu.pass('card_react', [params, t('gas'), t('vel'), noise, t('fwd'), image('next')], g()),
			curl: gpu.pass('card_curl', [params, t('next'), t('vel'), image('gas'), image('curl')], g()),
			move: gpu.pass('card_move', [params, t('vel'), t('gas'), t('curl'), noise, image('moved')], g()),
			divergence: gpu.pass('card_divergence', [params, t('moved'), image('rhs'), image('prs')], g()),
			pressure: gpu.pass('card_pressure', [params, t('rhs'), image('prs')], [Math.ceil(this.size[0] / 16), g()[1], 1]),
			project: gpu.pass('card_project', [params, t('prs'), t('moved'), image('vel')], g()),
			stats: gpu.pass('card_stats', [params, t('gas'), { buffer: this.stats }], [1, 1, 1]),
		};
		this.version++;
	}

	/** Copies fires to other layers, as they burn: [from, to] each. */
	copy(pairs: readonly (readonly [number, number])[], max: number): void {
		const last = Math.max(...pairs.map(([, to]) => to));
		if (last >= this.capacity) this.grow(this.room(last + 1, max));
		for (const [from, to] of pairs) {
			for (const n of ['gas', 'vel', 'prs'] as const) {
				const texture = this.tex[n]!;
				this.gpu.commands().copyTextureToTexture({ texture, origin: [0, 0, from] }, { texture, origin: [0, 0, to] }, [this.size[0], this.size[1], 1]);
			}
		}
	}

	/** Layers to make when `layers` are needed. */
	private room(layers: number, max: number): number {
		return Math.max(START, Math.min(Math.max(this.capacity * 2, layers), Math.max(max, layers)));
	}

	/**
	 * Runs `steps` steps of the first `layers` fires. `data`: one CARD block each (generated/layout.ts).
	 * `fresh`: layers that change hands and start empty. `report` gets four numbers per layer a few
	 * frames later: emission, its centre times the emission, soot.
	 */
	step(data: Float32Array, layers: number, steps: number, fresh: readonly number[], sweeps: number, max: number, report: (stats: Float32Array) => void): void {
		if (layers > this.capacity) this.grow(this.room(layers, max));
		const { gpu, passes: p } = this;
		for (const l of fresh) for (const n of ['gas', 'vel', 'prs'] as const) gpu.clear(this.tex[n]!, l);
		gpu.device.queue.writeBuffer(this.params!, 0, data as Float32Array<ArrayBuffer>, 0, layers * CARD.floats);
		for (const [k, pass] of Object.entries(p)) pass.groups[k === 'stats' ? 0 : 2] = layers;
		for (let i = 0; i < steps; i++) {
			gpu.run(p.forward!);
			gpu.run(p.react!);
			gpu.run(p.curl!);
			gpu.run(p.move!);
			gpu.run(p.divergence!);
			gpu.runPressure(p.pressure!, 0, sweeps, 1.75);
			gpu.run(p.project!);
		}
		if (this.pending) return;
		this.pending = true;
		gpu.run(p.stats!);
		const { epoch } = this;
		gpu.read(this.stats!, layers * 16, (stats) => {
			this.pending = false;
			if (epoch === this.epoch) report(stats);
		});
	}

	dispose(): void {
		this.epoch++;
		for (const t of Object.values(this.tex)) t.destroy();
		this.params?.destroy();
		this.stats?.destroy();
		this.tex = {};
		this.capacity = 0;
	}
}
