// The sound of the fires. A scene may have a hundred torches, but nobody can tell more than a dozen
// apart: the nearest ones get a voice, the others wait for theirs.
import { AudioListener, type Camera, MathUtils, Vector3 } from 'three';
import { type SoundInfo, SOUNDS } from '../generated/sounds.js';
import type { Assets } from './assets.js';
import type { SoundSource } from './types.js';

/** What a fire would like to be heard. */
export class FireSound {
	source: SoundSource = null;
	readonly position = new Vector3();
	/** Volume now (linear). 0: silent. */
	volume = 0;
	pitch = 1;
	/** Metres at which it is heard at full level, and beyond which it is not heard at all. */
	near = 1;
	far = 15;
	/** @internal */
	voice: Voice | null = null;
}

export const fromDb = (db: number): number => 10 ** (db / 20);

/** One sound that is playing: source → distance filter → volume → place. */
class Voice {
	readonly gain: GainNode;
	readonly filter: BiquadFilterNode;
	readonly panner: PannerNode;
	readonly source: AudioBufferSourceNode;
	done = false;

	constructor(context: AudioContext, out: AudioNode, buffer: AudioBuffer, info: SoundInfo | undefined, loop: boolean) {
		this.source = context.createBufferSource();
		this.source.buffer = buffer;
		this.filter = context.createBiquadFilter();
		this.filter.type = 'highshelf';
		this.filter.frequency.value = 7000;
		this.gain = context.createGain();
		this.gain.gain.value = 0;
		this.panner = context.createPanner();
		this.panner.panningModel = 'equalpower';
		this.panner.distanceModel = 'inverse';
		this.source.connect(this.filter).connect(this.gain).connect(this.panner).connect(out);
		this.source.onended = () => { this.done = true; };
		if (loop) {
			// Our files have a bit more of the loop at each end. Whatever the delay of the codec, what
			// repeats is a whole period of continuous sound: no click. Any other file repeats whole.
			const from = info ? (info.loop ?? 0) + 0.03 : 0;
			const length = info?.seconds ?? buffer.duration;
			this.source.loop = true;
			this.source.loopStart = from;
			this.source.loopEnd = from + length;
			this.source.start(0, from + Math.random() * length);
		} else this.source.start();
	}

	set(s: { position: Vector3; volume: number; pitch: number; near: number; far: number }, ear: Vector3, time: number, rate: number): void {
		const d = s.position.distanceTo(ear);
		this.panner.refDistance = s.near;
		this.panner.positionX.value = s.position.x;
		this.panner.positionY.value = s.position.y;
		this.panner.positionZ.value = s.position.z;
		// the air eats the highs, and at the end of its reach there is silence
		this.filter.gain.setTargetAtTime(-14 * (1 - Math.min(1, s.near / Math.max(d, 1e-3))), time, 0.1);
		this.gain.gain.setTargetAtTime(s.volume * Math.max(0, 1 - d / s.far), time, 0.03);
		this.source.playbackRate.value = s.pitch * rate;
	}

	stop(time: number): void {
		this.gain.gain.setTargetAtTime(0, time, 0.05);
		this.source.stop(time + 0.3);
		this.source.onended = () => this.panner.disconnect();
	}
}

const ear = new Vector3();

export class Sounds {
	/** Loops heard at the same time. */
	maxVoices = 12;

	private listener: AudioListener | null = null;
	/** Everything goes through it: the volume of the fires, apart from that of the game. */
	private bus: GainNode | null = null;
	private readonly own: boolean;
	private readonly playing = new Set<FireSound>();
	/** Loops heard now. */
	voices = 0;
	private readonly assets: Assets;
	private readonly buffers = new Map<string, Promise<AudioBuffer | null>>();
	private readonly shots: { voice: Voice; at: Parameters<Voice['set']>[0] }[] = [];
	private level = 1;
	private on = true;
	private readonly wake = () => { void this.listener?.context.resume(); };

	constructor(assets: Assets, listener: AudioListener | null) {
		this.assets = assets;
		this.listener = listener;
		this.own = listener === null;
	}

	/** Volume of every fire (0..1 and beyond). */
	get volume(): number { return this.level; }
	set volume(v: number) {
		this.level = v;
		if (this.bus) this.bus.gain.value = v;
	}

	/** Off: nothing is loaded and nothing is heard. */
	get enabled(): boolean { return this.on; }
	set enabled(v: boolean) {
		this.on = v;
		if (!v) this.hush();
	}

	private hush(): void {
		for (const s of [...this.playing]) this.silence(s);
		if (this.listener) for (const { voice } of this.shots) voice.stop(this.listener.context.currentTime);
		this.shots.length = 0;
		this.voices = 0;
	}

	/**
	 * @internal The server opens it while the game loads: it takes the browser some 50 ms. Browsers only
	 * let a page make noise after the player touches it.
	 */
	open(camera: Camera): AudioListener | null {
		if (!this.on || typeof AudioContext === 'undefined') return null;
		this.listener ??= new AudioListener();
		if (!this.bus) {
			this.bus = this.listener.context.createGain();
			this.bus.gain.value = this.level;
			this.bus.connect(this.listener.getInput());
		}
		if (this.own && this.listener.parent !== camera) camera.add(this.listener);
		if (this.listener.context.state === 'suspended') {
			addEventListener('pointerdown', this.wake, { once: true });
			addEventListener('keydown', this.wake, { once: true });
			return null;
		}
		return this.listener;
	}

	private pick(source: SoundSource): string | null {
		return Array.isArray(source) ? (source[Math.floor(Math.random() * source.length)] ?? null) : source;
	}

	private url(name: string): string {
		return name in SOUNDS ? this.assets.url(`sounds/${name}.mp3`) : this.assets.url(name);
	}

	private load(name: string, context: AudioContext): Promise<AudioBuffer | null> {
		const url = this.url(name);
		let b = this.buffers.get(url);
		if (!b) {
			b = fetch(url).then((r) => {
				if (!r.ok) throw new Error(`${r.status} ${url}`);
				return r.arrayBuffer();
			}).then((data) => context.decodeAudioData(data)).catch((e: unknown) => {
				console.warn('AnyFire: a sound could not be loaded.', e);
				return null;
			});
			this.buffers.set(url, b);
		}
		return b;
	}

	/** Loads sounds ahead of time. */
	async preload(...sources: SoundSource[]): Promise<void> {
		const context = this.listener?.context;
		if (!context) return;
		await Promise.all(sources.flat().filter((s) => s !== null).map((s) => this.load(s, context)));
	}

	/** Plays a sound once, somewhere in the scene. */
	play(source: SoundSource, position: Vector3, camera: Camera, o: { volume?: number; pitch?: number; near?: number; far?: number } = {}): void {
		const name = this.pick(source);
		const listener = this.open(camera);
		if (!name || !listener) return;
		const at = { position: position.clone(), volume: o.volume ?? 1, pitch: o.pitch ?? 1, near: o.near ?? 4, far: o.far ?? 60 };
		const context = listener.context as AudioContext;
		void this.load(name, context).then((buffer) => {
			if (buffer && this.on && this.bus) this.shots.push({ voice: new Voice(context, this.bus, buffer, undefined, false), at });
		});
	}

	/** Once per frame, with what every fire wants. `rate`: slow motion also slows the sound. */
	update(wanted: readonly FireSound[], camera: Camera, rate: number): void {
		this.voices = 0;
		if (!wanted.length && !this.shots.length) return;
		const listener = this.open(camera);
		if (!listener) return;
		const context = listener.context as AudioContext;
		listener.updateWorldMatrix(true, false);
		ear.setFromMatrixPosition(listener.matrixWorld);
		const pace = MathUtils.clamp(rate, 0.25, 4) ** 0.5;
		for (let i = this.shots.length - 1; i >= 0; i--) {
			const { voice, at } = this.shots[i]!;
			voice.set(at, ear, context.currentTime, pace);
			if (voice.done) {
				voice.panner.disconnect();
				this.shots.splice(i, 1);
			}
		}
		const loud = (s: FireSound) => s.volume * Math.min(1, s.near / Math.max(s.position.distanceTo(ear), 1e-3)) * (s.voice ? 1.3 : 1);
		const heard = wanted.filter((s) => s.source !== null && s.volume > 0.003 && s.position.distanceTo(ear) < s.far).map((s) => ({ s, l: loud(s) })).sort((a, b) => b.l - a.l).slice(0, this.maxVoices).map(({ s }) => s);
		const keep = new Set(heard);
		for (const s of wanted) if (s.voice && !keep.has(s)) this.silence(s);
		for (const s of heard) {
			if (!s.voice) {
				const name = this.pick(s.source)!;
				const url = this.url(name);
				const buffer = ready.get(url);
				if (buffer === undefined) {
					ready.set(url, null);
					void this.load(name, context).then((b) => ready.set(url, b));
				}
				if (!buffer) continue;
				s.voice = new Voice(context, this.bus!, buffer, (SOUNDS as Record<string, SoundInfo>)[name], true);
				this.playing.add(s);
			}
			s.voice.set(s, ear, context.currentTime, pace);
			this.voices++;
		}
	}

	silence(s: FireSound): void {
		if (s.voice && this.listener) s.voice.stop(this.listener.context.currentTime);
		s.voice = null;
		this.playing.delete(s);
	}

	dispose(): void {
		removeEventListener('pointerdown', this.wake);
		removeEventListener('keydown', this.wake);
		this.on = false;
		this.hush();
		this.bus?.disconnect();
		this.bus = null;
		if (this.own) this.listener?.removeFromParent();
		this.listener = null;
	}
}

/** Decoded loops, by URL (null: on its way, or missing). */
const ready = new Map<string, AudioBuffer | null>();
