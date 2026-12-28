// Fogueira numa clareira: o prefab com vento, brasas e fumaça ao luar.
import { Vector3 } from 'three/webgpu';
import type { AnyFire, AnyFireWind } from 'anyfire';
import { Demo, query } from '../demo.js';
import type { Hint } from '../hud.js';
import { tr } from '../i18n.js';

export default class Campfire extends Demo {
	private fire!: AnyFire;
	private wind!: AnyFireWind;

	protected override hints(): Hint[] {
		return [['Drag', 'orbit'], ['Scroll', 'zoom'], ['↑ ↓', 'firewood'], ['V', 'breeze', () => this.key('KeyV')], ['Space', 'put out / light', () => this.key('Space')], ['C', 'camera tour', () => this.key('KeyC')]];
	}

	protected override status(): string {
		return `${tr('firewood %d%%', Math.round(this.fire.intensity * 100))} · ${tr(this.wind.visible ? 'breeze on' : 'breeze off')}`;
	}

	protected override async ready(): Promise<void> {
		this.fire = this.world.root.getObjectByName('Fogueira')!.getObjectByName('Fire') as AnyFire;
		this.wind = this.world.root.getObjectByName('Vento') as AnyFireWind;
		this.wind.visible = query.has('wind');
		this.camera.cinematicPath = (t) => {
			const a = 0.6 + Math.sin(t * 0.07) * 0.9;
			return [new Vector3(Math.sin(a) * 4.4, 1.35 + Math.sin(t * 0.11) * 0.35, Math.cos(a) * 4.4), new Vector3(0, 0.75, 0)];
		};
		this.camera.cinematic = this.auto;
	}

	protected override key(code: string): boolean {
		const { fire, wind, camera } = this;
		if (code === 'ArrowUp') fire.intensity = Math.min(fire.intensity + 0.1, 1.5);
		else if (code === 'ArrowDown') fire.intensity = Math.max(fire.intensity - 0.1, 0.1);
		else if (code === 'KeyV') wind.visible = !wind.visible;
		else if (code === 'KeyC') camera.cinematic = !camera.cinematic;
		else if (code === 'Space') fire.emitting = !fire.emitting;
		else return false;
		return true;
	}
}
