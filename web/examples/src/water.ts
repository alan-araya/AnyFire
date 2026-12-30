// Água jogada nos objetos (Shift + clique): respingos e vapor onde ela bate. Partículas simples, na CPU.
import { InstancedBufferAttribute, InstancedMesh, MathUtils, Matrix4, MeshBasicNodeMaterial, type PerspectiveCamera, PlaneGeometry, Vector3 } from 'three/webgpu';
import { attribute, smoothstep, uv, vec4 } from 'three/tsl';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any;

interface Kind { count: number; life: number; width: number; spread: number; speed: [number, number]; pull: number; tint: [number, number, number, number]; grows: boolean }
const DROPS: Kind = { count: 110, life: 0.55, width: 0.045, spread: 70, speed: [1.2, 4.2], pull: -9.8, tint: [0.48, 0.64, 0.89, 0.8], grows: false };
const STEAM: Kind = { count: 30, life: 1.9, width: 1.1, spread: 80, speed: [0.2, 0.9], pull: 1.3, tint: [0.163, 0.196, 0.254, 0.13], grows: true };

class Puffs extends InstancedMesh<PlaneGeometry, MeshBasicNodeMaterial> {
	private readonly kind: Kind;
	private readonly at: Vector3[] = [];
	private readonly velocity: Vector3[] = [];
	private readonly age: Float32Array;
	private readonly alpha: InstancedBufferAttribute;
	private owed = 0;

	constructor(kind: Kind) {
		const g = new PlaneGeometry(1, 1);
		const alpha = new InstancedBufferAttribute(new Float32Array(kind.count), 1);
		g.setAttribute('alpha', alpha);
		const m = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false });
		const round: Node = (smoothstep as Node)(0.5, 0.05, (uv() as Node).sub(0.5).length());
		const [r, gr, b, a] = kind.tint;
		m.colorNode = vec4(r, gr, b, round.mul(a).mul(attribute('alpha', 'float')));
		super(g, m, kind.count);
		this.kind = kind;
		this.alpha = alpha;
		this.age = new Float32Array(kind.count).fill(Infinity);
		for (let i = 0; i < kind.count; i++) {
			this.at.push(new Vector3());
			this.velocity.push(new Vector3());
		}
		this.frustumCulled = false;
		this.castShadow = false;
	}

	step(delta: number, source: { at: Vector3; normal: Vector3; radius: number } | null, camera: PerspectiveCamera): void {
		const { kind, age } = this;
		this.owed += source ? (delta * kind.count) / kind.life : 0;
		const side = new Vector3();
		const m = new Matrix4();
		let alive = false;
		for (let i = 0; i < kind.count; i++) {
			age[i]! += delta;
			if (age[i]! >= kind.life && this.owed >= 1 && source) {
				this.owed--;
				age[i] = Math.random() * delta;
				this.at[i]!.randomDirection().multiplyScalar(source.radius * 0.4 * Math.random() ** (1 / 3)).add(source.at);
				// num cone em volta da normal
				side.randomDirection().cross(source.normal).normalize();
				this.velocity[i]!.copy(source.normal).applyAxisAngle(side, MathUtils.degToRad(kind.spread) * Math.random()).multiplyScalar(MathUtils.randFloat(...kind.speed));
			}
			const t = age[i]! / kind.life;
			if (t >= 1) {
				this.alpha.setX(i, 0);
				this.setMatrixAt(i, m.makeScale(0, 0, 0));
				continue;
			}
			alive = true;
			this.velocity[i]!.y += kind.pull * delta;
			this.at[i]!.addScaledVector(this.velocity[i]!, delta);
			this.alpha.setX(i, Math.min(t / 0.12, 1) * Math.min((1 - t) / 0.88, 1));
			const k = kind.width * (kind.grows ? 0.25 + 0.75 * t : 1);
			this.setMatrixAt(i, m.compose(this.at[i]!, camera.quaternion, side.setScalar(k)));
		}
		this.visible = alive;
		this.alpha.needsUpdate = this.instanceMatrix.needsUpdate = true;
		if (!source) this.owed = 0;
	}
}

export class Water {
	readonly parts = [new Puffs(DROPS), new Puffs(STEAM)];
	private source: { at: Vector3; normal: Vector3; radius: number } | null = null;
	private left = 0;

	/** Joga água num ponto; chame de novo enquanto o botão estiver apertado. */
	splash(at: Vector3, normal: Vector3, radius: number): void {
		this.source = { at: at.clone().addScaledVector(normal, 0.08), normal, radius };
		this.left = 0.22;
	}

	update(delta: number, camera: PerspectiveCamera): void {
		this.left -= delta;
		for (const p of this.parts) p.step(delta, this.left > 0 ? this.source : null, camera);
	}
}
