// Explosões à luz do dia: barris que detonam uns aos outros.
import { Frustum, Matrix4, type Object3D, Vector3 } from 'three/webgpu';
import { AnyFireExplosion, type AnyFireExplosiveBarrel } from 'anyfire';
import { Demo } from '../demo.js';
import type { Hint } from '../hud.js';
import { tr } from '../i18n.js';

export default class Explosion extends Demo {
	protected override manyLights = true;
	protected override solid = true;
	private barrels!: Object3D;
	private places: Matrix4[] = [];
	private shake = 0;
	private next = 1;

	protected override hints(): Hint[] {
		return [['Click', 'detonate'], ['Space', 'detonate the nearest', () => this.key('Space')], ['S', 'slow motion', () => this.key('KeyS')], ['R', 'bring the barrels back', () => this.key('KeyR')], ['Right drag', 'orbit'], ['Scroll', 'zoom']];
	}

	protected override status(): string {
		return this.server.timeScale < 0.5 ? tr('slow motion (1/5)') : '';
	}

	protected override async ready(): Promise<void> {
		this.server.maxVolumes = 8;
		this.barrels = this.world.root.getObjectByName('Barris')!;
		for (const b of this.barrels.children) {
			this.places.push(b.matrix.clone());
			this.watch(b as AnyFireExplosiveBarrel);
		}
		await this.server.prewarm('explosion', 2);
	}

	private watch(b: AnyFireExplosiveBarrel): void {
		b.addEventListener('exploded', () => {
			const d = this.camera.position.distanceTo(b.getWorldPosition(new Vector3()));
			this.shake = Math.max(this.shake, Math.min(Math.max(9 / Math.max(d, 1), 0.2), 1));
		});
	}

	protected override press(): void {
		const hit = this.pick();
		if (!hit) return;
		for (let o: Object3D | null = hit.object; o; o = o.parent) {
			if (!('isAnyFireExplosiveBarrel' in o)) continue;
			(o as AnyFireExplosiveBarrel).explode();
			return;
		}
		// clique no chão: uma carga ali mesmo
		const e = new AnyFireExplosion({ size: 0.7 });
		e.position.copy(hit.point).y += 0.1;
		this.scene.add(e);
		this.shake = 0.5;
	}

	protected override key(code: string): boolean {
		if (code === 'Space') this.detonate();
		else if (code === 'KeyS') this.server.timeScale = this.server.timeScale > 0.5 ? 0.2 : 1;
		else if (code === 'KeyR') void this.refill();
		else return false;
		return true;
	}

	/** O barril mais perto da câmera, de preferência um que se vê. */
	private detonate(): void {
		const seen = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse));
		const far = (b: Object3D) => { const at = b.getWorldPosition(new Vector3()); return at.distanceTo(this.camera.position) + (seen.containsPoint(at) ? 0 : 1000); };
		const best = this.barrels.children.filter((o) => 'isAnyFireExplosiveBarrel' in o).sort((a, b) => far(a) - far(b))[0];
		(best as AnyFireExplosiveBarrel | undefined)?.explode();
	}

	private async refill(): Promise<void> {
		for (const b of [...this.barrels.children]) {
			this.solids!.remove(b);
			b.removeFromParent();
		}
		for (const at of this.places) {
			const b = (await this.server.prefab('explosive_barrel')) as unknown as AnyFireExplosiveBarrel;
			at.decompose(b.position, b.quaternion, b.scale);
			this.barrels.add(b);
			this.solids!.barrel(b);
			this.watch(b);
		}
	}

	protected override process(delta: number): void {
		this.shake = Math.max(0, this.shake - delta * 1.6);
		const s = this.shake * this.shake * 0.02;
		const t = this.clock;
		// a câmera treme depois que a órbita a pôs no lugar
		this.camera.translateX((Math.sin(t * 71) + Math.sin(t * 113)) * s);
		this.camera.translateY((Math.sin(t * 83) + Math.sin(t * 127)) * s);
		if (!this.auto) return;
		this.next -= delta;
		if (this.next > 0) return;
		this.next = 9;
		if (this.barrels.children.some((o) => 'isAnyFireExplosiveBarrel' in o)) this.detonate();
		else {
			void this.refill();
			this.next = 1;
		}
	}
}
