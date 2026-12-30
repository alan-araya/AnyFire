// Bola de fogo: clique para arremessar. Onde bate, explode, empurra os caixotes (corpos do Rapier) e
// acende o que tem AnyFireBurnable.
import { MathUtils, type Object3D, Vector3 } from 'three/webgpu';
import { AnyFireProjectile } from 'anyfire';
import { Demo, query } from '../demo.js';
import type { Hint } from '../hud.js';
import { tr } from '../i18n.js';

export default class Fireball extends Demo {
	protected override manyLights = true;
	protected override solid = true;
	private readonly speed = 15;
	private hand!: Object3D;
	private targets!: Object3D;
	private thrown = 0;
	private next = 1.2;

	protected override hints(): Hint[] {
		return [['Click', 'throw'], ['Right drag', 'orbit'], ['Scroll', 'zoom'], ['S', 'slow motion', () => this.key('KeyS')], ['R', 'restart', () => this.key('KeyR')]];
	}

	protected override status(): string {
		return this.thrown > 0 ? tr('fireballs thrown: %d', this.thrown) : '';
	}

	protected override async ready(): Promise<void> {
		this.hand = this.world.root.getObjectByName('Mao')!;
		this.targets = this.world.root.getObjectByName('Alvos')!;
		await this.server.prewarm('fireball', 2);
		// a explosão do impacto também (0,45 é o impactSize da bola)
		await this.server.prewarm('explosion', 2, 0.45);
		if (query.has('slow')) this.server.timeScale = Number(query.get('slow'));
	}

	protected override press(): void {
		const hit = this.pick();
		this.throwAt(hit ? hit.point : this.ray.at(18, new Vector3()));
	}

	private throwAt(at: Vector3): void {
		const ball = new AnyFireProjectile();
		const from = this.hand.getWorldPosition(new Vector3());
		const way = new Vector3().subVectors(at, from);
		// compensa a queda no caminho
		way.y += 0.5 * ball.fall * (way.length() / this.speed) ** 2;
		this.scene.add(ball);
		ball.launch(from, way.normalize().multiplyScalar(this.speed));
		this.thrown++;
		this.server.sounds.play('fireball_cast', from, this.camera, { near: 6, pitch: MathUtils.randFloat(0.9, 1.1) });
	}

	protected override process(delta: number): void {
		if (!this.auto) return;
		this.next -= delta;
		if (this.next > 0) return;
		this.next = 2.6;
		const list = this.targets.children;
		if (list.length) this.throwAt(list[(this.thrown * 3) % list.length]!.getWorldPosition(new Vector3()).add(new Vector3(0, 0.9, 0)));
	}

	protected override key(code: string): boolean {
		if (code === 'KeyS') this.server.timeScale = this.server.timeScale > 0.5 ? 0.25 : 1;
		else if (code === 'KeyR') location.reload();
		else return false;
		return true;
	}
}
