import { readTres, writeTres } from './tres.js';
import { PROFILE_DEFAULTS, PROFILE_FIELDS, PROFILES, type ProfileData, type ProfileName } from '../generated/profiles.js';

export const LUT_SIZE = 256;
export const T_MAX = 2.2;

const clamp = (x: number, a: number, b: number) => Math.min(Math.max(x, a), b);
const smoothstep = (a: number, b: number, x: number) => {
	const t = clamp((x - a) / (b - a), 0, 1);
	return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** sRGB → linear, with the exact curve (as in Godot). */
export const toLinear = (c: number) => (c < 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

const lobe = (x: number, mu: number, s1: number, s2: number) => {
	const v = (x - mu) / (x < mu ? s1 : s2);
	return Math.exp(-0.5 * v * v);
};

/**
 * Linear sRGB colour of a black body, brightest channel = 1. Planck's law integrated with the CIE
 * 1931 curves (analytic fit by Wyman et al. 2013).
 */
export function blackbody(kelvin: number): [number, number, number] {
	let x = 0;
	let y = 0;
	let z = 0;
	for (let l = 380; l <= 780; l += 10) {
		const planck = 1 / (l ** 5 * (Math.exp(1.4388e7 / (l * kelvin)) - 1));
		x += planck * (1.056 * lobe(l, 599.8, 37.9, 31) + 0.362 * lobe(l, 442, 16, 26.7) - 0.065 * lobe(l, 501.1, 20.4, 26.2));
		y += planck * (0.821 * lobe(l, 568.8, 46.9, 40.5) + 0.286 * lobe(l, 530.9, 16.3, 31.1));
		z += planck * (1.217 * lobe(l, 437, 11.8, 36) + 0.681 * lobe(l, 459, 26, 13.8));
	}
	const r = Math.max(3.2406 * x - 1.5372 * y - 0.4986 * z, 0);
	const g = Math.max(-0.9689 * x + 1.8758 * y + 0.0415 * z, 0);
	const b = Math.max(0.0557 * x - 0.204 * y + 1.057 * z, 0);
	const top = Math.max(r, g, b, 1e-30);
	return [r / top, g / top, b / top];
}

/** The ramps take a few milliseconds to integrate and most fires use the same one. */
const ramps = new Map<string, Float32Array>();
/** Keeps the last ones: a game may change the colour of its fires all the time. */
export function remember<T>(map: Map<string, T>, key: string, value: T): T {
	if (map.size >= 64) map.delete(map.keys().next().value!);
	map.set(key, value);
	return value;
}
const builtIn = new Map<string, AnyFireProfile>();

/** What a profile can be made from: a profile, the name of a built-in one, or just its fields. */
export type ProfileSource = AnyFireProfile | ProfileName | Partial<ProfileData>;

// (the fields come from the Godot addon: see generated/profiles.ts)
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export interface AnyFireProfile extends ProfileData {}

/**
 * What kind of fire this is: size, emitter, combustion, motion, look, light and sparks.
 *
 *     const f = new AnyFireProfile('torch', { buoyancy: 6, tint: [0.2, 1, 0.4], palette: 'tinted' });
 *
 * Change a fire that is already burning with `profile.set({ ... })`. Units are metres and seconds.
 * Temperature 1 is the yellow-orange of a soot flame (~1900 K), 0.15 is where it stops glowing, 2
 * is white.
 */
export class AnyFireProfile {
	/** Goes up with every `set()`: the fires look at it to know that something changed. */
	version = 0;
	/** The built-in profile it started from. */
	name = '';

	constructor(from: ProfileSource = {}, changes: Partial<ProfileData> = {}) {
		const base = typeof from === 'string' ? AnyFireProfile.data(from) : from instanceof AnyFireProfile ? from.data() : from;
		Object.assign(this, structuredClone(PROFILE_DEFAULTS), structuredClone(base), structuredClone(changes));
		if (typeof from === 'string') this.name = from;
		else if (from instanceof AnyFireProfile) this.name = from.name;
	}

	/** The profile itself, or the built-in one with that name (always the same object). */
	static from(source: ProfileSource): AnyFireProfile {
		if (source instanceof AnyFireProfile) return source;
		if (typeof source !== 'string') return new AnyFireProfile(source);
		let p = builtIn.get(source);
		if (!p) builtIn.set(source, p = new AnyFireProfile(source));
		return p;
	}

	private static data(name: string): Partial<ProfileData> {
		const p = (PROFILES as Record<string, Partial<ProfileData>>)[name];
		if (!p) throw new Error(`AnyFire: there is no profile called "${name}". Try ${Object.keys(PROFILES).join(', ')}.`);
		return p;
	}

	/** Changes it while it burns. */
	set(changes: Partial<ProfileData>): this {
		Object.assign(this, structuredClone(changes));
		this.version++;
		return this;
	}

	/** All its fields, as a plain object. */
	data(): ProfileData {
		const out: Record<string, unknown> = {};
		for (const k of Object.keys(PROFILE_DEFAULTS)) out[k] = structuredClone(this[k as keyof ProfileData]);
		return out as unknown as ProfileData;
	}

	/** Only what differs from the defaults, with the names Godot uses: the same file opens in both. */
	toJSON(): Record<string, unknown> {
		const out: Record<string, unknown> = {};
		for (const [k, info] of Object.entries(PROFILE_FIELDS)) {
			const v = this[k as keyof ProfileData];
			if (JSON.stringify(v) !== JSON.stringify(PROFILE_DEFAULTS[k as keyof ProfileData])) out[info.godot] = v;
		}
		return out;
	}

	/** Reads what `toJSON` wrote. Names it does not know are ignored. */
	static fromJSON(json: Record<string, unknown>): AnyFireProfile {
		const changes: Record<string, unknown> = {};
		for (const [k, info] of Object.entries(PROFILE_FIELDS)) {
			const v = json[info.godot] ?? json[k];
			if (v !== undefined) changes[k] = typeof v === 'string' ? v.toLowerCase() : v;
		}
		return new AnyFireProfile(changes as Partial<ProfileData>);
	}

	/** The same as a .tres, the file Godot keeps a profile in: save it anywhere in the project. */
	toTres(): string {
		return writeTres(this.toJSON());
	}

	/** Reads the text of a profile saved in either form: JSON, or the .tres of Godot. */
	static parse(text: string): AnyFireProfile {
		if (/^\s*\{/.test(text)) return AnyFireProfile.fromJSON(JSON.parse(text) as Record<string, unknown>);
		if (!/script_class="AnyFireProfile"|anyfire_profile\.gd/.test(text)) throw new Error('AnyFire: this is not a fire profile (.json or .tres).');
		return AnyFireProfile.fromJSON(readTres(text));
	}

	// ---- what the simulation asks -------------------------------------------------------------------

	/** Share of the box that is open `age` seconds after the fire was lit (at size 1). */
	boxShare(age: number): number {
		if (this.startSize >= 1) return 1;
		return lerp(this.startSize, 1, smoothstep(0, 1, clamp((age - this.growthDelay) / Math.max(this.growthTime, 0.01), 0, 1)));
	}

	/** Blast: how big the ball is (0..1) `age` seconds after it was lit, and how fast its volume grows (1/s). */
	swell(age: number): [number, number] {
		const seed = 0.18;
		const ease = 1.7;
		const d = Math.max(this.duration, 0.001);
		const left = clamp(1 - age / d, 0, 1);
		const r = 1 - (1 - seed) * left ** ease;
		return [r, (3 * (1 - seed) * ease * left ** (ease - 1)) / d / r];
	}

	// ---- colours --------------------------------------------------------------------------------------

	/** HDR colour of gas at temperature `t`. */
	ramp(t: number): [number, number, number] {
		// nothing below the Draper point (~0.15), then a compressed version of the real T⁴ and up
		const power = smoothstep(0.1, 0.4, t) * t ** 2.2 * (1 + 0.9 * t * t);
		if (this.palette === 'tinted') {
			// deep, saturated edges and a core that washes out to white
			const top = Math.max(...this.tint, 1e-3);
			const a = smoothstep(0.2, 0.8, t);
			const b = smoothstep(0.9, 1.9, t) * 0.75;
			return this.tint.map((c) => lerp(lerp((c / top) ** 2, c / top, a), 1, b) * power) as [number, number, number];
		}
		if (this.palette === 'gradient' && this.gradient) {
			const [r, g, b, a] = sample(this.gradient.offsets, this.gradient.colors, t / T_MAX);
			return [r! * power * a!, g! * power * a!, b! * power * a!];
		}
		const [r, g, b] = blackbody(800 + t * 1100);
		// embers: a deeper red on the cold edges
		const warm = smoothstep(0.2, 0.9, t);
		return [r * power, g * (0.72 + 0.42 * warm) * power, b * (0.3 + 0.35 * warm) * power];
	}

	/** What makes two ramps equal. */
	get lutKey(): string {
		return this.palette === 'tinted' ? `t${this.tint.join()}` : this.palette === 'gradient' && this.gradient ? `g${JSON.stringify(this.gradient)}` : 'blackbody';
	}

	/** Colour ramp of this fire: temperature 0..T_MAX → HDR colour (RGBA, LUT_SIZE texels). */
	lut(): Float32Array {
		const key = this.lutKey;
		let data = ramps.get(key);
		if (!data) {
			data = new Float32Array(LUT_SIZE * 4);
			for (let i = 0; i < LUT_SIZE; i++) data.set([...this.ramp((i / (LUT_SIZE - 1)) * T_MAX), 1], i * 4);
			remember(ramps, key, data);
		}
		return data;
	}
}

/** Linear interpolation between the points of a gradient, as Godot's Gradient.sample(). */
function sample(offsets: number[], colors: number[][], at: number): number[] {
	const get = (i: number) => { const c = colors[i] ?? [1, 1, 1]; return [c[0]!, c[1]!, c[2]!, c[3] ?? 1]; };
	if (at <= offsets[0]!) return get(0);
	for (let i = 1; i < offsets.length; i++) {
		if (at > offsets[i]!) continue;
		const t = (at - offsets[i - 1]!) / Math.max(offsets[i]! - offsets[i - 1]!, 1e-6);
		const a = get(i - 1);
		const b = get(i);
		return a.map((x, k) => lerp(x, b[k]!, t));
	}
	return get(offsets.length - 1);
}
