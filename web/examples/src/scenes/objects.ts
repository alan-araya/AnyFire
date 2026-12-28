// Fogo em objetos: cada um é um modelo comum com um AnyFireBurnable dentro. Clique acende no ponto
// clicado; Shift + clique joga água enquanto o botão estiver apertado. Serve também à cena da casa.
import { Box3, type Object3D, Vector3 } from 'three/webgpu';
import type { AnyFireBurnable } from 'anyfire';
import { burnableOf, Demo } from '../demo.js';
import type { Hint } from '../hud.js';
import { tr } from '../i18n.js';
import { Water } from '../water.js';

export default class Objects extends Demo {
	protected override manyLights = true;
	private things!: Object3D;
	private readonly water = new Water();
	private pouring = false;
	private pourWait = 0;
	private quiet = 0;
	private lit = false;
	/** À espera da vez: um objeto a cada 0,3 s. */
	private toLight: [AnyFireBurnable, Vector3][] = [];
	private nextLight = 0;

	private get radius(): number { return (this.world.props['ignite_radius'] as number | undefined) ?? 0.35; }
	private get wet(): number { return (this.world.props['water_radius'] as number | undefined) ?? 0.9; }

	protected override hints(): Hint[] {
		return [['Click', 'light'], ['Shift + click', 'throw water'], ['Space', String(this.world.props['space_hint'] ?? 'light them all'), () => this.key('Space')], ['Right drag', 'orbit'], ['Scroll', 'zoom'], ['R', 'restart', () => this.key('KeyR')]];
	}

	protected override status(): string {
		const all = this.server.burnables;
		const burning = all.filter((b) => b.isBurning()).length;
		const worst = Math.max(0, ...all.map((b) => b.consumed));
		return burning > 0 || worst > 0.01 ? tr('%d on fire · up to %d%% consumed', burning, Math.round(worst * 100)) : '';
	}

	protected override async ready(): Promise<void> {
		this.server.maxVolumes = 8;
		this.things = this.world.root.getObjectByName('Objetos')!;
		this.scene.add(...this.water.parts);
		addEventListener('pointerup', () => { this.pouring = false; });
	}

	protected override press(e: PointerEvent): void {
		if (e.shiftKey) {
			this.pouring = true;
			this.pourWait = 0.1;
			this.pour();
			return;
		}
		const hit = this.pick([this.things]);
		const b = hit && burnableOf(hit.object);
		if (!hit || !b) return;
		b.ignite(hit.point, this.radius);
		this.server.sounds.play('ignite', hit.point, this.camera, { near: 8 });
	}

	/** Água no que está sob o mouse. Molha todos os objetos no raio: o fogo costuma estar na divisa. */
	private pour(): void {
		const hit = this.pick();
		if (!hit) return;
		const normal = (hit.normal?.clone() ?? new Vector3(0, 1, 0)).transformDirection(hit.object.matrixWorld);
		this.water.splash(hit.point, normal, this.wet);
		for (const b of this.server.burnables) {
			if (b.nearestPoint(hit.point).distanceTo(hit.point) >= this.wet) continue;
			b.extinguish(hit.point, this.wet);
			if (!b.isBurning() || this.clock < this.quiet) continue;
			this.quiet = this.clock + 3;
			this.server.sounds.play('sizzle', hit.point, this.camera, { near: 8 });
		}
	}

	private lightAll(): void {
		const all = this.server.burnables;
		const eye = this.camera.position;
		const sparks = (this.world.props['sparks'] as [number, number, number][] | undefined) ?? [];
		if (sparks.length) {
			this.toLight = sparks.map((s) => {
				const at = new Vector3(...s);
				const near = all.map((b) => ({ b, d: b.nearestPoint(at).distanceTo(at) })).sort((x, y) => x.d - y.d)[0]!;
				return [near.b, at];
			});
			return;
		}
		this.toLight = all.map((b): [AnyFireBurnable, Vector3] => {
			// embaixo, do lado de quem olha
			const at = b.worldBox(new Box3()).getCenter(new Vector3()).setY(0.25);
			return [b, at.add(new Vector3().subVectors(eye, at).setY(0).clampLength(0, 3))];
		}).sort((a, b) => eye.distanceToSquared(a[1]) - eye.distanceToSquared(b[1]));
	}

	protected override key(code: string): boolean {
		if (code === 'Space') this.lightAll();
		else if (code === 'KeyR') location.reload();
		else return false;
		return true;
	}

	protected override process(delta: number): void {
		if (this.auto && !this.lit && this.clock > 1) {
			this.lit = true;
			this.lightAll();
		}
		this.pourWait -= delta;
		if (this.pouring && this.pourWait <= 0) {
			this.pourWait = 0.1;
			this.pour();
		}
		this.water.update(delta, this.camera);
		if (!this.toLight.length || this.clock < this.nextLight) return;
		this.nextLight = this.clock + 0.3;
		const [b, near] = this.toLight.shift()!;
		const at = b.nearestSurface(near);
		b.ignite(at, this.radius);
		this.server.sounds.play('ignite', at, this.camera, { near: 8 });
	}
}
