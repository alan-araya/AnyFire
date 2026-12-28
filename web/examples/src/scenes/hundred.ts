// Teste de desempenho: muitas tochas iguais. As mais próximas queimam como volume 3D, as outras como
// cartões 2D que dividem poucas simulações.
import { MathUtils, type Object3D, Vector3 } from 'three/webgpu';
import { type AnyFire, type Prefab } from 'anyfire';
import { Demo, query } from '../demo.js';
import type { Hint } from '../hud.js';
import { tr } from '../i18n.js';

const COUNTS = [10, 25, 50, 100, 200, 400];

export default class Hundred extends Demo {
	protected override manyLights = true;
	private field!: Object3D;
	private torches: Prefab[] = [];
	private count = Number(query.get('n') ?? 100);
	private allCards = query.has('cards');
	private planting = 0;

	protected override hints(): Hint[] {
		return [['WASD', 'fly'], ['Hold mouse', 'look'], ['↑', 'more', () => this.key('ArrowUp')], ['↓', 'fewer', () => this.key('ArrowDown')], ['1 2', 'automatic, 2D only'], ['+ −', '3D volumes'], ['C', 'camera tour', () => this.key('KeyC')]];
	}

	protected override status(): string {
		return this.allCards ? tr('%d torches, all in 2D', this.count) : tr('%d torches, the nearest %d in 3D', this.count, this.server.maxVolumes);
	}

	protected override async ready(): Promise<void> {
		this.field = this.world.root.getObjectByName('Tochas')!;
		this.server.maxVolumes = Number(query.get('volumes') ?? 4);
		this.camera.cinematicPath = (t) => {
			const z = 14 - MathUtils.euclideanModulo(t * 1.1, 44);
			return [new Vector3(Math.sin(t * 0.21) * 1.6, 1.75 + Math.sin(t * 0.3) * 0.25, z), new Vector3(Math.sin(t * 0.13) * 1.5, 1.35, z - 7)];
		};
		this.camera.cinematic = this.auto;
		await this.plant();
	}

	private async plant(): Promise<void> {
		const turn = ++this.planting;
		const { count } = this;
		const made = await Promise.all(Array.from({ length: Math.max(count - this.torches.length, 0) }, () => this.server.prefab('hand_torch')));
		if (turn !== this.planting) return;
		this.torches.push(...made);
		for (const t of this.torches.splice(count)) t.removeFromParent();
		const rnd = MathUtils.seededRandom;
		rnd(5);
		// alameda: pares dos dois lados do caminho e, com muitas, mais fileiras para fora
		const rows = Math.ceil(count / 2 / 22);
		this.torches.forEach((t, i) => {
			const side = i % 2 === 0 ? 1 : -1;
			const k = Math.floor(i / 2);
			t.position.set(side * (2.5 + (k % rows) * 2.1) + (rnd() - 0.5) * 0.3, 0.85, 12 - Math.floor(k / rows) * 2 + (rnd() - 0.5) * 0.4);
			t.rotation.set((rnd() - 0.5) * 0.12, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.12);
			t.scale.setScalar(1.3);
			const f: AnyFire = t.fire;
			f.volumeDistance = 6;
			// cem luzes somadas: cada uma mais fraca que a de uma tocha sozinha
			f.lightScale = 0.4;
			f.mode = this.allCards ? 'card' : 'auto';
			this.field.add(t);
		});
	}

	protected override key(code: string): boolean {
		const at = COUNTS.reduce((best, c, i) => (Math.abs(c - this.count) < Math.abs(COUNTS[best]! - this.count) ? i : best), 0);
		if (code === 'ArrowUp' || code === 'ArrowDown') {
			this.count = COUNTS[MathUtils.clamp(at + (code === 'ArrowUp' ? 1 : -1), 0, COUNTS.length - 1)]!;
			void this.plant();
		} else if (code === 'Digit1' || code === 'Digit2') {
			this.allCards = code === 'Digit2';
			for (const t of this.torches) t.fire.mode = this.allCards ? 'card' : 'auto';
		} else if (code === 'Equal' || code === 'NumpadAdd') this.server.maxVolumes = Math.min(this.server.maxVolumes + 1, 16);
		else if (code === 'Minus' || code === 'NumpadSubtract') this.server.maxVolumes = Math.max(this.server.maxVolumes - 1, 0);
		else if (code === 'KeyC') this.camera.cinematic = !this.camera.cinematic;
		else return false;
		return true;
	}
}
