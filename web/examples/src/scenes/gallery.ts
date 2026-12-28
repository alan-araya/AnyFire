// Galeria: um pedestal por prefab. As setas passam de um para o outro; cada item diz, nos dados que vêm
// do Godot, o nome, a descrição, de onde a câmera olha e quanta contraluz pede (a fumaça só recebe luz
// direcional). Só o item em foco tem som e luz de vitrine.
import { type DirectionalLight, MathUtils, type Object3D, type SpotLight, Vector3 } from 'three/webgpu';
import { AnyFire } from 'anyfire';
import { Demo, query } from '../demo.js';
import type { Hint } from '../hud.js';
import { tr } from '../i18n.js';

export default class Gallery extends Demo {
	private items: Object3D[] = [];
	private readonly fires = new Map<Object3D, AnyFire[]>();
	private readonly loud = new Map<AnyFire, number>();
	private lamp!: SpotLight;
	private back!: DirectionalLight;
	private index = 0;
	private t = 1;
	private from: [Vector3, Vector3] = [new Vector3(), new Vector3()];

	protected override hints(): Hint[] {
		return [['←', 'previous', () => this.show(this.index - 1)], ['→', 'next fire', () => this.show(this.index + 1)], ['Drag', 'orbit'], ['Scroll', 'zoom'], ['M', '3D, 2D or automatic', () => this.key('KeyM')], ['Space', 'put out / light', () => this.key('Space')]];
	}

	protected override async ready(): Promise<void> {
		this.server.maxVolumes = 5;
		this.items = this.world.root.getObjectByName('Itens')!.children.slice();
		this.back = this.world.sun!;
		for (const it of this.items) {
			const list: AnyFire[] = [];
			it.traverse((n) => { if (n instanceof AnyFire) list.push(n); });
			this.fires.set(it, list);
			for (const f of list) this.loud.set(f, f.soundDb);
			// uma luz de vitrine para todos: ela muda de lugar com o foco (luzes a mais recompilam os materiais)
			const holder = it.getObjectByName('Luz')!;
			const spot = holder.children[0] as SpotLight;
			holder.updateWorldMatrix(true, true);
			it.userData['lamp'] = { at: spot.getWorldPosition(new Vector3()), to: spot.target.getWorldPosition(new Vector3()), range: spot.distance };
			if (!this.lamp) {
				this.lamp = spot;
				this.scene.add(spot, spot.target);
			}
			holder.removeFromParent();
		}
		const asked = this.items.findIndex((i) => i.name.toLowerCase() === query.get('item')?.toLowerCase());
		this.show(Math.max(asked, 0), true);
	}

	private view(it: Object3D): [Vector3, Vector3] {
		const m = it.userData as Record<string, number>;
		const focus = it.getWorldPosition(new Vector3());
		focus.y += m['foco'] ?? 1;
		return [new Vector3(m['lado'] ?? 0.35, m['altura'] ?? 0.16, 1).normalize().multiplyScalar(m['dist'] ?? 2.5).add(focus), focus];
	}

	private show(i: number, now = false): void {
		this.index = MathUtils.euclideanModulo(i, this.items.length);
		const it = this.items[this.index]!;
		this.from = [this.camera.position.clone(), this.camera.target.clone()];
		this.t = now ? 1 : 0;
		if (now) this.camera.place(...this.view(it));
		const l = it.userData['lamp'] as { at: Vector3; to: Vector3; range: number };
		this.lamp.position.copy(l.at);
		this.lamp.target.position.copy(l.to);
		this.lamp.distance = l.range;
	}

	private get focused(): AnyFire[] {
		return this.fires.get(this.items[this.index]!) ?? [];
	}

	protected override status(): string {
		const it = this.items[this.index]!;
		const how = { auto: 'automatic (2D far, 3D near)', volume: '3D volume', card: '2D card' }[this.focused[0]?.mode ?? 'auto'];
		return `${this.index + 1}/${this.items.length}  ${tr(String(it.userData['titulo'] ?? it.name))}\n${tr(String(it.userData['texto'] ?? ''))}\n${tr(how)}`;
	}

	protected override key(code: string): boolean {
		if (code === 'ArrowRight' || code === 'KeyD') this.show(this.index + 1);
		else if (code === 'ArrowLeft' || code === 'KeyA') this.show(this.index - 1);
		else if (code === 'KeyM') for (const f of this.focused) f.mode = ({ auto: 'volume', volume: 'card', card: 'auto' } as const)[f.mode];
		else if (code === 'Space') for (const f of this.focused) { if (f.emitting) f.stop(); else f.play(); }
		else return false;
		return true;
	}

	protected override process(delta: number): void {
		const near = new Set(this.focused);
		for (const [f, db] of this.loud) {
			const goal = near.has(f) ? db : -80;
			const pace = delta * (near.has(f) ? 90 : 60);
			f.soundDb = Math.abs(goal - f.soundDb) <= pace ? goal : f.soundDb + Math.sign(goal - f.soundDb) * pace;
		}
		const it = this.items[this.index]!;
		this.back.intensity = MathUtils.damp(this.back.intensity, ((it.userData['contraluz'] as number | undefined) ?? 0.17) * Math.PI, 3, delta);
		if (this.auto && this.clock % 5 < delta) this.show(this.index + 1);
		if (this.t >= 1) return;
		this.t = Math.min(this.t + delta / 1.1, 1);
		const k = MathUtils.smoothstep(this.t, 0, 1);
		const [at, look] = this.view(it);
		const p = this.from[0].clone().lerp(at, k);
		p.z += Math.sin(k * Math.PI) * 0.9;
		this.camera.place(p, this.from[1].clone().lerp(look, k));
	}
}
