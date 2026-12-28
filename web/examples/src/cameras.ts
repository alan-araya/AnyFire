// As duas câmeras das cenas, com o mesmo jeito das do Godot (scripts/scene/orbit_camera.gd e
// free_camera.gd): orbital com amortecimento e livre, em primeira pessoa.
import { MathUtils, PerspectiveCamera, Vector3 } from 'three/webgpu';
import type { NodeData } from 'anyfire';

export type Path = (time: number) => [Vector3, Vector3];
const UP = new Vector3(0, 1, 0);
const smooth = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

export abstract class DemoCamera extends PerspectiveCamera {
	cinematic = false;
	cinematicPath: Path | null = null;
	readonly target = new Vector3();
	protected readonly ui: HTMLElement;
	private readonly lens: number;

	constructor(d: NodeData, ui: HTMLElement) {
		const p = d.props as Record<string, number>;
		super(p['fov'] ?? 75, innerWidth / innerHeight, p['near'] ?? 0.05, p['far'] ?? 4000);
		this.ui = ui;
		this.lens = this.fov;
		this.fit();
		if (d.position) this.position.set(...d.position);
		if (d.quaternion) this.quaternion.set(...d.quaternion);
	}

	/** Numa tela em pé, abre a lente: o que cabia na largura continua cabendo. */
	fit(aspect = innerWidth / innerHeight): void {
		this.aspect = aspect;
		this.fov = MathUtils.radToDeg(2 * Math.atan(Math.tan(MathUtils.degToRad(this.lens) / 2) * Math.max(1, 1.25 / this.aspect)));
		this.updateProjectionMatrix();
	}

	abstract place(at: Vector3, look: Vector3): void;
	abstract update(delta: number, time: number): void;
}

export class OrbitCamera extends DemoCamera {
	minDistance: number;
	maxDistance: number;
	private readonly button: number;
	private readonly shift: number;
	private now = { yaw: 0, polar: 1.2, distance: 16 };
	private goal = { yaw: 0, polar: 1.2, distance: 16 };
	private readonly goalTarget = new Vector3();
	private drag: 'turn' | 'pan' | null = null;
	private pinch = 0;
	private readonly touches = new Map<number, [number, number]>();

	constructor(d: NodeData, ui: HTMLElement) {
		super(d, ui);
		const p = d.props as Record<string, unknown>;
		this.minDistance = (p['min_distance'] as number | undefined) ?? 3;
		this.maxDistance = (p['max_distance'] as number | undefined) ?? 46;
		// no Godot o botão direito é o 2; com ele, o esquerdo fica livre para a cena
		this.button = p['orbit_button'] === 2 ? 2 : 0;
		this.shift = (p['h_offset'] as number | undefined) ?? 0;
		this.target.set(...((p['target'] as [number, number, number] | undefined) ?? [-2.6, 2.6, 0]));
		this.goalTarget.copy(this.target);
		this.from(this.position);
		this.apply();
		ui.addEventListener('pointerdown', this.onDown);
		addEventListener('pointermove', this.onMove);
		addEventListener('pointerup', this.onUp);
		addEventListener('pointercancel', this.onUp);
		ui.addEventListener('wheel', this.onWheel, { passive: false });
	}

	place(at: Vector3, look: Vector3): void {
		this.target.copy(look);
		this.goalTarget.copy(look);
		this.from(at);
		this.apply();
	}

	private from(at: Vector3): void {
		const o = new Vector3().subVectors(at, this.target);
		const l = o.length();
		this.now = { distance: MathUtils.clamp(l, this.minDistance, this.maxDistance), polar: MathUtils.clamp(Math.acos(MathUtils.clamp(o.y / Math.max(l, 1e-3), -1, 1)), 0.02, Math.PI * 0.495), yaw: Math.atan2(o.x, o.z) };
		this.goal = { ...this.now };
	}

	private interrupt(): void {
		if (!this.cinematic) return;
		this.cinematic = false;
		this.from(this.position);
	}

	private readonly onDown = (e: PointerEvent) => {
		this.touches.set(e.pointerId, [e.clientX, e.clientY]);
		if (e.pointerType === 'touch') this.drag = this.touches.size === 1 ? (this.button === 0 ? 'turn' : null) : 'turn';
		else this.drag = e.button === this.button ? 'turn' : e.button === 0 ? null : 'pan';
		if (this.drag) this.interrupt();
		this.pinch = 0;
	};

	private readonly onMove = (e: PointerEvent) => {
		const was = this.touches.get(e.pointerId);
		if (!was) return;
		const [dx, dy] = [e.clientX - was[0], e.clientY - was[1]];
		this.touches.set(e.pointerId, [e.clientX, e.clientY]);
		if (this.touches.size === 2) {
			const [a, b] = [...this.touches.values()] as [[number, number], [number, number]];
			const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
			if (this.pinch) this.goal.distance = MathUtils.clamp((this.goal.distance * this.pinch) / d, this.minDistance, this.maxDistance);
			this.pinch = d;
		}
		if (this.drag === 'turn') {
			// uma altura de tela arrastada = uma volta inteira
			this.goal.yaw -= (dx / innerHeight) * Math.PI * 2;
			this.goal.polar = MathUtils.clamp(this.goal.polar - (dy / innerHeight) * Math.PI * 2, 0.02, Math.PI * 0.495);
		} else if (this.drag === 'pan') {
			const k = (this.now.distance * Math.tan(MathUtils.degToRad(this.fov) / 2) * 2) / innerHeight;
			this.goalTarget.addScaledVector(new Vector3().setFromMatrixColumn(this.matrixWorld, 0), -dx * k).addScaledVector(new Vector3().setFromMatrixColumn(this.matrixWorld, 1), dy * k);
			this.goalTarget.y = Math.max(this.goalTarget.y, 0.2);
		}
	};

	private readonly onUp = (e: PointerEvent) => {
		this.touches.delete(e.pointerId);
		if (!this.touches.size) this.drag = null;
	};

	private readonly onWheel = (e: WheelEvent) => {
		e.preventDefault();
		this.interrupt();
		this.goal.distance = MathUtils.clamp(this.goal.distance * 0.92 ** (-e.deltaY / 100), this.minDistance, this.maxDistance);
	};

	update(delta: number, time: number): void {
		if (this.cinematic && this.cinematicPath) {
			const [at, look] = this.cinematicPath(time);
			this.target.copy(look);
			this.goalTarget.copy(look);
			this.from(at);
		} else {
			const k = smooth(9, delta);
			for (const n of ['yaw', 'polar', 'distance'] as const) this.now[n] = MathUtils.lerp(this.now[n], this.goal[n], k);
			this.target.lerp(this.goalTarget, k);
		}
		this.apply();
	}

	private apply(): void {
		const { yaw, polar, distance } = this.now;
		const s = Math.sin(polar);
		this.position.set(s * Math.sin(yaw), Math.cos(polar), s * Math.cos(yaw)).multiplyScalar(distance).add(this.target);
		this.position.y = Math.max(this.position.y, 0.08);
		this.lookAt(this.target);
		if (this.shift) this.translateX(this.shift);
		this.updateMatrixWorld();
	}
}

export class FreeCamera extends DemoCamera {
	speed = 1.4;
	private yaw = 0;
	private pitch = 0;
	private readonly velocity = new Vector3();
	private readonly keys = new Set<string>();
	private looking = false;

	constructor(d: NodeData, ui: HTMLElement) {
		super(d, ui);
		this.fromTurn();
		ui.addEventListener('pointerdown', () => { this.looking = true; this.interrupt(); });
		addEventListener('pointerup', () => { this.looking = false; });
		addEventListener('pointermove', (e) => {
			if (!this.looking) return;
			this.yaw -= e.movementX * 0.0022;
			this.pitch = MathUtils.clamp(this.pitch - e.movementY * 0.0022, -1.5, 1.5);
		});
		ui.addEventListener('wheel', (e) => { e.preventDefault(); this.speed = MathUtils.clamp(this.speed * 1.25 ** -Math.sign(e.deltaY), 0.15, 12); }, { passive: false });
		addEventListener('keydown', (e) => this.keys.add(e.code));
		addEventListener('keyup', (e) => this.keys.delete(e.code));
		addEventListener('blur', () => { this.keys.clear(); this.looking = false; });
	}

	place(at: Vector3, look: Vector3): void {
		this.position.copy(at);
		this.lookAt(look);
		this.fromTurn();
		this.velocity.set(0, 0, 0);
	}

	private fromTurn(): void {
		this.updateMatrixWorld();
		const f = new Vector3().setFromMatrixColumn(this.matrixWorld, 2).negate();
		this.yaw = Math.atan2(-f.x, -f.z);
		this.pitch = Math.asin(MathUtils.clamp(f.y, -1, 1));
	}

	private interrupt(): void {
		if (!this.cinematic) return;
		this.cinematic = false;
		this.fromTurn();
	}

	update(delta: number, time: number): void {
		const key = (...c: string[]) => Number(c.some((x) => this.keys.has(x)));
		const move = new Vector3(key('KeyD') - key('KeyA'), key('KeyE') - key('KeyQ'), key('KeyS') - key('KeyW'));
		if (move.lengthSq() > 0) this.interrupt();
		if (this.cinematic && this.cinematicPath) {
			const [at, look] = this.cinematicPath(time);
			this.position.copy(at);
			this.lookAt(look);
			this.fromTurn();
			return;
		}
		this.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
		this.updateMatrixWorld();
		const up = move.y;
		move.y = 0;
		if (move.lengthSq() > 0) move.normalize();
		move.applyQuaternion(this.quaternion).addScaledVector(UP, up).multiplyScalar(this.speed * (key('ShiftLeft', 'ShiftRight') ? 3 : 1) * (key('ControlLeft') ? 0.25 : 1));
		this.velocity.lerp(move, smooth(10, delta));
		this.position.addScaledVector(this.velocity, delta);
		this.updateMatrixWorld();
	}
}
