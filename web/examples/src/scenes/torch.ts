// A tocha na mão: segue o mouse como um objeto com peso. A mesma tocha em 3D (volume) e em 2D
// (cartão que encara a câmera), lado a lado ou uma de cada vez.
import { MathUtils, Matrix4, type Object3D, Plane, Quaternion, Raycaster, Vector3 } from 'three/webgpu';
import type { AnyFire } from 'anyfire';
import { Demo, query } from '../demo.js';
import type { Hint } from '../hud.js';
import { tr } from '../i18n.js';

type View = '3d' | '2d' | 'both';

export default class Torch extends Demo {
	private view: View = 'both';
	private readonly hands: { node: Object3D; fire: AnyFire; at: Vector3; speed: Vector3 }[] = [];
	private readonly goal = new Vector3(0, 1.25, 0);
	private idle = 0;
	private seenMouse = '';
	private readonly ray = new Raycaster();

	protected override hints(): Hint[] {
		return [['Mouse', 'swing the torch'], ['Drag', 'orbit'], ['1 2 3', '3D, 2D, both'], ['F', 'show the 2D card', () => this.key('KeyF')], ['Space', 'put out / light', () => this.key('Space')]];
	}

	protected override async ready(): Promise<void> {
		for (const [name, mode] of [['Mao3D', 'volume'], ['Mao2D', 'card']] as const) {
			const node = this.world.root.getObjectByName(name)!;
			const fire = node.getObjectByName('Fire') as AnyFire;
			fire.mode = mode;
			this.hands.push({ node, fire, at: new Vector3(), speed: new Vector3() });
		}
		this.server.showCards = query.has('cards');
		this.show((query.get('view') as View | null) ?? 'both');
		this.idle = this.auto ? 99 : 0;
	}

	private show(v: View): void {
		this.view = v;
		this.hands[0]!.node.visible = v !== '2d';
		this.hands[1]!.node.visible = v !== '3d';
		this.hands.forEach((h, i) => h.at.copy(this.target(i)));
	}

	protected override status(): string {
		return tr({ '3d': '3D volume', '2d': '2D card', both: 'left: 3D volume · right: 2D card' }[this.view]);
	}

	private target(i: number): Vector3 {
		const right = new Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0).setY(0).normalize();
		return new Vector3().copy(this.goal).addScaledVector(right, this.view === 'both' ? (i * 2 - 1) * 0.52 : 0);
	}

	protected override key(code: string): boolean {
		if (code === 'Digit1') this.show('3d');
		else if (code === 'Digit2') this.show('2d');
		else if (code === 'Digit3') this.show('both');
		else if (code === 'KeyF') this.server.showCards = !this.server.showCards;
		else if (code === 'Space') for (const h of this.hands) h.fire.emitting = !h.fire.emitting;
		else return false;
		return true;
	}

	protected override process(delta: number): void {
		const now = `${this.mouse.x},${this.mouse.y}`;
		if (this.mouseSeen && !this.auto && now !== this.seenMouse) {
			this.seenMouse = now;
			this.idle = 0;
			this.ray.setFromCamera(this.mouse, this.camera);
			const plane = new Plane().setFromNormalAndCoplanarPoint(new Vector3().setFromMatrixColumn(this.camera.matrixWorld, 2), this.camera.target);
			const hit = this.ray.ray.intersectPlane(plane, new Vector3());
			if (hit) this.goal.copy(hit).clamp(new Vector3(-1.2, 0.5, -1.2), new Vector3(1.2, 2, 1.2));
		}
		this.idle += delta;
		if (this.idle > 4) {
			// ninguém mexe: a tocha passeia sozinha, com paradas
			const t = this.clock * 0.9;
			const lively = MathUtils.smoothstep(Math.sin(this.clock * 0.45), -0.2, 0.5);
			this.goal.set(Math.sin(t * 2.6) * 0.3 * lively, 1.22 + Math.sin(t * 1.7) * 0.12 * lively, Math.cos(t * 1.9) * 0.14 * lively);
		}
		const dt = Math.min(delta, 0.033);
		const right = new Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
		const axis = new Vector3().setFromMatrixColumn(this.camera.matrixWorld, 2).negate().setY(0).normalize();
		this.hands.forEach((h, i) => {
			// mola amortecida: a mão atrasa, passa um pouco e volta
			h.speed.addScaledVector(this.target(i).sub(h.at).multiplyScalar(140).addScaledVector(h.speed, -17), dt);
			h.at.addScaledVector(h.speed, dt);
			h.node.position.copy(h.at);
			const lean = MathUtils.clamp(h.speed.dot(right) * 0.16, -0.6, 0.6);
			h.node.quaternion.slerp(new Quaternion().setFromRotationMatrix(new Matrix4().makeRotationAxis(axis, lean)), 1 - Math.exp(-10 * dt));
		});
	}
}
