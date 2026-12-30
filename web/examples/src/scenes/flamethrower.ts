// Lança-chamas: o jato é um AnyFire com a forma JET (gotas de combustível que voam e queimam no
// caminho). Quem acende os alvos é o próprio gás simulado: cada um tem um AnyFireBurnable e o fogo do
// jato tem `ignites` alto. Não há raio nem código de dano aqui, só mira e gatilho.
import { Box3, Matrix4, type Object3D, Quaternion, Vector3 } from 'three/webgpu';
import type { AnyFire } from 'anyfire';
import { burnableOf, Demo } from '../demo.js';
import type { Hint } from '../hud.js';
import { tr } from '../i18n.js';

export default class Flamethrower extends Demo {
	protected override manyLights = true;
	private gun!: Object3D;
	private fire!: AnyFire;
	private firing = false;
	private aimed = '';
	private readonly aim = new Vector3(0, 1, -6);

	protected override hints(): Hint[] {
		return [['Mouse', 'aim'], ['Hold click', 'fire'], ['Right drag', 'orbit'], ['Scroll', 'zoom'], ['R', 'restart', () => this.key('KeyR')]];
	}

	protected override status(): string {
		const n = this.server.burnables.filter((b) => b.isBurning()).length;
		return n > 0 ? tr('%d on fire', n) : '';
	}

	protected override async ready(): Promise<void> {
		this.server.maxVolumes = 8;
		const { root } = this.world;
		this.gun = root.getObjectByName('Flamethrower')!.parent!;
		this.fire = this.gun.getObjectByName('Fire') as AnyFire;
		this.fire.emitting = false;
		// o que para o jato
		this.server.solids = ['Chao', 'Objetos', 'Coluna', 'Mureta'].map((n) => root.getObjectByName(n)!);
		addEventListener('pointerup', () => { this.firing = false; });
	}

	protected override press(): void {
		this.firing = true;
	}

	protected override key(code: string): boolean {
		if (code === 'KeyR') location.reload();
		else if (code === 'Space') this.firing = !this.firing;
		else return false;
		return true;
	}

	protected override process(delta: number): void {
		if (this.auto) {
			const sweep = this.world.props['sweep'] as string[];
			const turn = Math.floor(this.clock / 2.6);
			this.firing = this.clock > 0.8 && turn < sweep.length * 2;
			const target = this.world.root.getObjectByName(sweep[turn % sweep.length]!.split('/').at(-1)!)!;
			burnableOf(target)!.worldBox(new Box3()).getCenter(this.aim).add(new Vector3(Math.sin(this.clock * 2.1) * 0.25, Math.sin(this.clock * 3.3) * 0.2, 0));
		} else {
			const now = `${this.mouse.x},${this.mouse.y},${this.camera.position.x},${this.camera.position.z}`;
			if (now !== this.aimed) {
				this.aimed = now;
				const hit = this.pick();
				if (hit) this.aim.copy(hit.point);
			}
		}
		const to = new Vector3().subVectors(this.aim, this.gun.getWorldPosition(new Vector3()));
		if (to.length() > 0.3) {
			const goal = new Quaternion().setFromRotationMatrix(new Matrix4().lookAt(new Vector3(), to, new Vector3(0, 1, 0)));
			this.gun.quaternion.slerp(goal, 1 - Math.exp(-9 * delta));
		}
		this.fire.emitting = this.firing;
	}
}
