// O ar que brilha em volta do fogo. No Godot quem faz isso é a névoa volumétrica; aqui é uma conta por
// pixel: a luz que cada chama espalha até chegar à câmera, em ar de densidade igual por toda parte.
// (Sem sombras no ar. As amostras são repartidas em ângulos iguais a partir da luz, onde ela é forte.)
import { type DirectionalLight, Matrix4, type PerspectiveCamera, type PointLight, Vector3, Vector4 } from 'three/webgpu';
import { exp, float, Fn, getViewPosition, If, length, Loop, max, min, screenUV, sqrt, uniform, uniformArray, vec3, vec4 } from 'three/tsl';
import type { AnyFireServer } from 'anyfire';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any;

const LIGHTS = 6;
const STEPS = 4;

export interface AirSettings {
	/** Quanto o ar segura de luz por metro. */
	density: number;
	/** Cor do ar (linear). */
	albedo: [number, number, number];
	/** Até onde vai (m). */
	reach: number;
}

export class Air {
	private readonly spots = Array.from({ length: LIGHTS }, () => new Vector4());
	private readonly tints = Array.from({ length: LIGHTS }, () => new Vector4());
	private readonly count = uniform(0, 'int');
	private readonly sunTint = uniform(new Vector3());
	private readonly sunWay = uniform(new Vector3(0, 1, 0));
	private readonly inverse = uniform(new Matrix4());
	private readonly server: AnyFireServer;

	constructor(server: AnyFireServer) {
		this.server = server;
	}

	/** `picture`: a cena em cor linear; `depth`: a profundidade dela. */
	node(picture: Node, depth: Node, s: AirSettings): Node {
		const spots = uniformArray(this.spots, 'vec4') as Node;
		const tints = uniformArray(this.tints, 'vec4') as Node;
		return (Fn as Node)(() => {
			const p: Node = (getViewPosition as Node)(screenUV, depth, this.inverse).toVar();
			const far: Node = length(p).toVar();
			const ray: Node = p.div(far).toVar();
			const reach: Node = min(far, s.reach).toVar();
			const glow: Node = vec3(0).toVar();
			(Loop as Node)({ start: 0, end: this.count, type: 'int' }, ({ i }: { i: Node }) => {
				const spot: Node = spots.element(i).toVar();
				const tint: Node = tints.element(i).toVar();
				const t0: Node = spot.xyz.dot(ray).toVar();
				const h2: Node = max(spot.xyz.dot(spot.xyz).sub(t0.mul(t0)), 0.0009).toVar();
				const half: Node = sqrt(max(spot.w.mul(spot.w).sub(h2), 0)).toVar();
				const from: Node = max(t0.sub(half), 0).toVar();
				const to: Node = min(t0.add(half), reach).toVar();
				If(to.greaterThan(from), () => {
					const h: Node = sqrt(h2).toVar();
					const a: Node = from.sub(t0).div(h).atan().toVar();
					const span: Node = to.sub(t0).div(h).atan().sub(a).toVar();
					const sum: Node = float(0).toVar();
					(Loop as Node)({ start: 0, end: STEPS, type: 'int', name: 'k' }, ({ k }: { k: Node }) => {
						const t: Node = a.add(span.mul(float(k).add(0.5).div(STEPS))).tan().mul(h);
						const d2: Node = t.mul(t).add(h2).toVar();
						const n: Node = d2.div(spot.w.mul(spot.w)).toVar();
						const fade: Node = max(float(1).sub(n.mul(n)), 0);
						sum.addAssign(fade.mul(fade).mul(d2.pow(float(1).sub(tint.w.mul(0.5)))));
					});
					glow.addAssign(tint.xyz.mul(sum.mul(span).div(h.mul(STEPS))));
				});
			});
			const clear: Node = exp(reach.mul(-s.density)).toVar();
			// o ar espalha um pouco mais para a frente (Henyey-Greenstein, g = 0,2)
			const phase: Node = float(0.96).div(float(1.04).sub(ray.dot(this.sunWay).mul(0.4)).pow(1.5));
			const albedo = vec3(...s.albedo);
			const out: Node = picture.rgb.mul(clear).add(glow.mul(albedo).mul(s.density)).add(this.sunTint.mul(albedo).mul(phase).mul(clear.oneMinus()));
			return vec4(out, 1);
		})();
	}

	/** Uma vez por quadro, depois do fogo. */
	update(camera: PerspectiveCamera, suns: readonly DirectionalLight[]): void {
		const eye = new Vector3().setFromMatrixPosition(camera.matrixWorld);
		const lamps = (this.server.root.children as PointLight[]).filter((l) => l.isPointLight && l.intensity > 0.01);
		const rank = (l: PointLight) => (l.intensity * l.distance) / (1 + l.position.distanceToSquared(eye));
		lamps.sort((a, b) => rank(b) - rank(a)).length = Math.min(lamps.length, LIGHTS);
		// a intensidade do three.js já é π × a energia; espalhada para todos os lados, 1/4π
		lamps.forEach((l, i) => {
			const p = l.position.clone().applyMatrix4(camera.matrixWorldInverse);
			const k = l.intensity / (4 * Math.PI);
			this.spots[i]!.set(p.x, p.y, p.z, l.distance);
			this.tints[i]!.set(l.color.r * k, l.color.g * k, l.color.b * k, l.decay);
		});
		this.count.value = lamps.length;
		const tint = this.sunTint.value.set(0, 0, 0);
		for (const s of suns) tint.add(new Vector3(s.color.r, s.color.g, s.color.b).multiplyScalar(s.intensity / (4 * Math.PI)));
		if (suns[0]) this.sunWay.value.subVectors(suns[0].getWorldPosition(new Vector3()), suns[0].target.getWorldPosition(new Vector3())).normalize().transformDirection(camera.matrixWorldInverse);
		this.inverse.value.copy(camera.projectionMatrixInverse);
	}
}
