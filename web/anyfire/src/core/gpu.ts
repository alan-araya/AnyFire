// Thin layer over WebGPU: textures, passes and the command stream of a frame. It mirrors AnyFireGpu
// of the Godot addon, and knows nothing about three.js: any engine that gives it a GPUDevice can
// run the solver.

import { KERNELS, type Binding, type KernelName } from '../generated/kernels.js';

export type Int3 = readonly [number, number, number];

const SLOT = 256;                 // minUniformBufferOffsetAlignment
const RING = 1024 * SLOT;         // parameter blocks of one frame

interface Pipeline {
	pipeline: GPUComputePipeline;
	layout: GPUBindGroupLayout;
	bindings: readonly Binding[];
	/** Takes its parameter block at an offset of the ring. */
	dynamic: boolean;
	push: boolean;
}

/** What a binding points to: its place in the list given to `pass()` is its number in the kernel. */
export type Resource = { texture: GPUTexture; sampler?: GPUSampler } | { buffer: GPUBuffer } | { block: number };

/** One dispatch: pipeline, resources and number of groups. */
export interface Pass {
	kernel: Pipeline;
	group: GPUBindGroup;
	groups: [number, number, number];
}

interface Reading {
	bytes: number;
	done: (data: Float32Array) => void;
}

export class Gpu {
	readonly device: GPUDevice;
	/** Periodic 3D noise, baked once. */
	readonly noise: GPUTexture;
	readonly linearClamp: GPUSampler;
	readonly linearRepeat: GPUSampler;
	/** False once the device is gone: nothing runs any more. */
	alive = true;
	/** Measure the GPU time of each frame (`ms`), where the device can. */
	timing = false;
	/** GPU time of the last frame that was measured (ms). */
	ms = 0;

	private kernels = new Map<string, Pipeline>();
	private ring: GPUBuffer;
	private staging = new Float32Array(RING / 4);
	private used = 0;
	private pushBuffer: GPUBuffer;
	private pushGroup: GPUBindGroup | null = null;
	private pushLayout: GPUBindGroupLayout;
	private pushSlots = new Map<string, number>();
	private encoder: GPUCommandEncoder | null = null;
	private open: GPUComputePassEncoder | null = null;
	private readings: Reading[] = [];
	private readSize = 0;
	private readBuffer: GPUBuffer | null = null;
	private readPool: GPUBuffer[] = [];
	private clears = new Map<string, GPUComputePipeline>();
	private queries: { set: GPUQuerySet; resolve: GPUBuffer; used: number; busy: boolean } | null = null;

	constructor(device: GPUDevice) {
		this.device = device;
		void device.lost.then(() => { this.alive = false; });
		const sampler = (mode: GPUAddressMode) => device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: mode, addressModeV: mode, addressModeW: mode });
		this.linearClamp = sampler('clamp-to-edge');
		this.linearRepeat = sampler('repeat');
		this.ring = device.createBuffer({ label: 'anyfire params', size: RING, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
		this.pushBuffer = device.createBuffer({ label: 'anyfire push', size: SLOT * 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
		this.pushLayout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true } }] });
		this.noise = this.texture([64, 64, 64], 'rgba8unorm', 'noise');
		this.run(this.pass('noise', [{ texture: this.noise }], [16, 16, 16]));
		this.submit();
	}

	// ---- resources ----------------------------------------------------------------------------

	/** A 3D texture, or a 2D array when `layers` is given. New textures are empty. */
	texture(size: Int3 | readonly [number, number], format: GPUTextureFormat, name: string, layers = 0): GPUTexture {
		return this.device.createTexture({
			label: 'anyfire ' + name,
			size: layers > 0 ? [size[0], size[1], layers] : [size[0], size[1], size[2] ?? 1],
			dimension: layers > 0 ? '2d' : '3d',
			format,
			usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST,
		});
	}

	storage(floats: number, name: string): GPUBuffer {
		return this.device.createBuffer({ label: 'anyfire ' + name, size: floats * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
	}

	/** Read through a linear filter, clamped to the edge. */
	tex(texture: GPUTexture): Resource {
		return { texture, sampler: this.linearClamp };
	}

	/** Read through a linear filter that wraps around. */
	wrap(texture: GPUTexture): Resource {
		return { texture, sampler: this.linearRepeat };
	}

	// ---- passes ----------------------------------------------------------------------------------

	/** Compiles every kernel ahead of time, in parallel: later nothing has to wait for one. */
	async warm(): Promise<void> {
		await Promise.all((Object.keys(KERNELS) as KernelName[]).map(async (name) => {
			if (this.kernels.has(name)) return;
			const { made, descriptor } = this.describe(name);
			made.pipeline = await this.device.createComputePipelineAsync(descriptor);
			if (!this.kernels.has(name)) this.kernels.set(name, made);
		}));
		await Promise.all((['3d', '2d_array'] as const).flatMap((dim) => (['rgba16float', 'r32float'] as const).map(async (format) => {
			this.clears.set(`${dim}|${format}`, await this.device.createComputePipelineAsync(this.eraser(dim, format)));
		})));
	}

	private kernel(name: KernelName): Pipeline {
		const ready = this.kernels.get(name);
		if (ready) return ready;
		const { made, descriptor } = this.describe(name);
		made.pipeline = this.device.createComputePipeline(descriptor);
		this.kernels.set(name, made);
		return made;
	}

	private describe(name: KernelName): { made: Pipeline; descriptor: GPUComputePipelineDescriptor } {
		const { device } = this;
		const { code, bindings }: { code: string; bindings: readonly Binding[] } = KERNELS[name];
		const entries: GPUBindGroupLayoutEntry[] = [];
		let push = false;
		let dynamic = false;
		for (const b of bindings) {
			const entry = { binding: b.binding, visibility: GPUShaderStage.COMPUTE };
			const viewDimension = b.dim === '2d_array' ? '2d-array' : b.dim;
			if (b.kind === 'push') push = true;
			else if (b.kind === 'texture') {
				entries.push({ ...entry, texture: { sampleType: b.sampler ? 'float' : 'unfilterable-float', viewDimension } });
				if (b.sampler) entries.push({ ...entry, binding: 100 + b.binding, sampler: {} });
			} else if (b.kind === 'image') {
				entries.push({ ...entry, storageTexture: { access: b.access === 'write' ? 'write-only' : 'read-write', format: b.format!, viewDimension } });
			} else {
				dynamic ||= b.kind === 'uniform';
				entries.push({ ...entry, buffer: { type: b.kind === 'uniform' ? 'uniform' : b.kind === 'read' ? 'read-only-storage' : 'storage', hasDynamicOffset: b.kind === 'uniform' } });
			}
		}
		const layout = device.createBindGroupLayout({ entries });
		return {
			made: { layout, bindings, dynamic, push, pipeline: null as unknown as GPUComputePipeline },
			descriptor: {
				label: 'anyfire ' + name,
				layout: device.createPipelineLayout({ bindGroupLayouts: push ? [layout, this.pushLayout] : [layout] }),
				compute: { module: device.createShaderModule({ label: 'anyfire ' + name, code }), entryPoint: 'main' },
			},
		};
	}

	/** `list[i]` is what the kernel calls binding i. `{ block: floats }` is a parameter block (see `params`). */
	pass(name: KernelName, list: readonly (Resource | null)[], groups: [number, number, number]): Pass {
		const kernel = this.kernel(name);
		const entries: GPUBindGroupEntry[] = [];
		for (const b of kernel.bindings) {
			if (b.group !== 0) continue;
			const r = list[b.binding];
			if (!r) throw new Error(`AnyFire: ${name} misses binding ${b.binding}`);
			if ('block' in r) entries.push({ binding: b.binding, resource: { buffer: this.ring, size: r.block * 4 } });
			else if ('buffer' in r) entries.push({ binding: b.binding, resource: { buffer: r.buffer } });
			else {
				entries.push({ binding: b.binding, resource: r.texture.createView({ dimension: b.dim === '2d_array' ? '2d-array' : b.dim }) });
				if (b.sampler) entries.push({ binding: 100 + b.binding, resource: r.sampler ?? this.linearClamp });
			}
		}
		return { kernel, groups, group: this.device.createBindGroup({ layout: kernel.layout, entries }) };
	}

	/** Copies a parameter block for the passes to come. Give what it returns to `run`. */
	params(data: Float32Array): number {
		const bytes = Math.ceil(data.byteLength / SLOT) * SLOT;
		if (this.used + bytes > RING) this.submit();
		const at = this.used;
		this.staging.set(data, at / 4);
		this.used += bytes;
		return at;
	}

	/** A constant for the kernels that take one (a push constant in Vulkan). */
	push(values: readonly number[]): number {
		const key = values.join();
		let slot = this.pushSlots.get(key);
		if (slot === undefined) {
			slot = this.pushSlots.size;
			if (slot >= 64) throw new Error('AnyFire: too many push constants');
			this.pushSlots.set(key, slot);
			this.device.queue.writeBuffer(this.pushBuffer, slot * SLOT, new Float32Array([values[0] ?? 0, values[1] ?? 0, values[2] ?? 0, values[3] ?? 0]));
		}
		return slot * SLOT;
	}

	private begin(): GPUComputePassEncoder {
		if (this.open) return this.open;
		this.encoder ??= this.device.createCommandEncoder({ label: 'anyfire' });
		const q = this.timing ? this.clock() : null;
		const timestampWrites = q && !q.busy && q.used < 126 ? { querySet: q.set, beginningOfPassWriteIndex: q.used++, endOfPassWriteIndex: q.used++ } : undefined;
		return this.open = this.encoder.beginComputePass({ label: 'anyfire', timestampWrites });
	}

	private clock() {
		if (!this.queries && this.device.features.has('timestamp-query')) {
			this.queries = {
				set: this.device.createQuerySet({ type: 'timestamp', count: 128 }), used: 0, busy: false,
				resolve: this.device.createBuffer({ size: 1024, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }),
			};
		}
		return this.queries;
	}

	run(p: Pass, params = 0, push = -1): void {
		const cp = this.begin();
		cp.setPipeline(p.kernel.pipeline);
		if (p.kernel.dynamic) cp.setBindGroup(0, p.group, [params]);
		else cp.setBindGroup(0, p.group);
		if (p.kernel.push) {
			this.pushGroup ??= this.device.createBindGroup({ layout: this.pushLayout, entries: [{ binding: 0, resource: { buffer: this.pushBuffer, size: 16 } }] });
			cp.setBindGroup(1, this.pushGroup, [Math.max(push, 0)]);
		}
		cp.dispatchWorkgroups(p.groups[0], p.groups[1], p.groups[2]);
	}

	/** Red-black relaxation, in place. */
	runPressure(p: Pass, params: number, iterations: number, omega: number): void {
		for (let i = 0; i < iterations; i++) {
			// the last sweep does not over-relax: it leaves no checkerboard behind
			const w = i < iterations - 1 ? omega : 1;
			this.run(p, params, this.push([0, w]));
			this.run(p, params, this.push([1, w]));
		}
	}

	copy(from: GPUTexture, to: GPUTexture, size: Int3): void {
		const e = this.commands();
		e.copyTextureToTexture({ texture: from }, { texture: to }, size as [number, number, number]);
	}

	private eraser(dim: '3d' | '2d_array', format: GPUTextureFormat): GPUComputePipelineDescriptor {
		const at = dim === '3d' ? 'id' : 'id.xy, 0';
		const code = `@group(0) @binding(0) var t: texture_storage_${dim}<${format}, write>;
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3<u32>) { textureStore(t, ${at}, vec4<f32>(0.0)); }`;
		return { label: 'anyfire clear', layout: 'auto', compute: { module: this.device.createShaderModule({ label: 'anyfire clear', code }), entryPoint: 'main' } };
	}

	/** Fills a 3D texture (or one layer of an array) with zeros. */
	clear(texture: GPUTexture, layer = -1): void {
		const { device } = this;
		const dim = texture.dimension === '3d' ? '3d' : '2d_array';
		const key = `${dim}|${texture.format}`;
		let pipeline = this.clears.get(key);
		if (!pipeline) this.clears.set(key, pipeline = device.createComputePipeline(this.eraser(dim, texture.format)));
		const view = dim === '3d' ? texture.createView() : texture.createView({ dimension: '2d-array', baseArrayLayer: Math.max(layer, 0), arrayLayerCount: 1 });
		const cp = this.begin();
		cp.setPipeline(pipeline);
		cp.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: view }] }));
		cp.dispatchWorkgroups(Math.ceil(texture.width / 4), Math.ceil(texture.height / 4), dim === '3d' ? Math.ceil(texture.depthOrArrayLayers / 4) : 1);
	}

	/** The encoder of this frame, outside any compute pass. */
	commands(): GPUCommandEncoder {
		this.open?.end();
		this.open = null;
		this.encoder ??= this.device.createCommandEncoder({ label: 'anyfire' });
		return this.encoder;
	}

	/** Brings a small buffer back to the CPU, a few frames later. */
	read(from: GPUBuffer, bytes: number, done: (data: Float32Array) => void): void {
		const size = Math.ceil(bytes / 8) * 8;
		if (this.readBuffer && this.readSize + size > this.readBuffer.size) return;      // next time
		this.readBuffer ??= this.readPool.pop() ?? this.device.createBuffer({ label: 'anyfire readback', size: 16384, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
		this.commands().copyBufferToBuffer(from, 0, this.readBuffer, this.readSize, bytes);
		this.readings.push({ bytes: size, done });
		this.readSize += size;
	}

	/** Sends everything recorded so far. */
	submit(): void {
		if (this.used > 0) this.device.queue.writeBuffer(this.ring, 0, this.staging, 0, this.used / 4);
		this.used = 0;
		if (!this.encoder) return;
		this.open?.end();
		this.open = null;
		const q = this.queries;
		if (q && !q.busy && q.used > 0) {
			const { used } = q;
			q.busy = true;
			this.encoder.resolveQuerySet(q.set, 0, used, q.resolve, 0);
			this.read(q.resolve, used * 8, (data) => {
				const t = new BigUint64Array(data.buffer.slice(data.byteOffset, data.byteOffset + used * 8));
				let sum = 0;
				for (let i = 0; i < used; i += 2) sum += Number(t[i + 1]! - t[i]!) / 1e6;
				this.ms = sum;
				q.used = 0;
				q.busy = false;
			});
		}
		this.device.queue.submit([this.encoder.finish()]);
		this.encoder = null;
		const buffer = this.readBuffer;
		if (!buffer) return;
		const list = this.readings;
		const size = this.readSize;
		this.readBuffer = null;
		this.readings = [];
		this.readSize = 0;
		void buffer.mapAsync(GPUMapMode.READ, 0, size).then(() => {
			const all = buffer.getMappedRange(0, size).slice(0);
			buffer.unmap();
			this.readPool.push(buffer);
			let at = 0;
			for (const r of list) {
				r.done(new Float32Array(all, at, r.bytes / 4));
				at += r.bytes;
			}
		}, () => { /* the device is gone */ });
	}

	static groups(size: Int3, local = 4): [number, number, number] {
		return [Math.ceil(size[0] / local), Math.ceil(size[1] / local), Math.ceil(size[2] / local)];
	}

	dispose(): void {
		this.alive = false;
		this.ring.destroy();
		this.pushBuffer.destroy();
		this.noise.destroy();
		this.queries?.set.destroy();
		this.queries?.resolve.destroy();
		for (const b of this.readPool) b.destroy();
		this.readPool = [];
	}
}
