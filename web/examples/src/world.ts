// Monta uma cena de exemplo a partir do que sai do Godot (scenes.json, refeito por npm run generate): luzes, céu, névoa, chão,
// capim, modelos e objetos que queimam. O fogo em si é todo do pacote.
import {
	AmbientLight, BoxGeometry, type BufferGeometry, Color, CylinderGeometry, DirectionalLight, Group, HemisphereLight, InstancedMesh, MathUtils, Matrix4, Mesh, MeshBasicMaterial,
	MeshStandardMaterial, type Object3D, type PerspectiveCamera, PlaneGeometry, Quaternion, RepeatWrapping, type Scene, SphereGeometry, SpotLight, SRGBColorSpace, type Texture, Vector3,
} from 'three/webgpu';
import { color, dot, float, floor, fract, length, max, mix, normalize, normalWorldGeometry, positionView, sin, step, vec2, vec3, fog } from 'three/tsl';
import { type AnyFireServer, build, type NodeData } from 'anyfire';
import type { AirSettings } from './air.js';
import data from './scenes.json';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any;
type Rgb = [number, number, number];
type Props = Record<string, unknown>;

/** O que a câmera e o pós-processamento precisam saber. */
export interface Look {
	exposure: number;
	bloom: number;
	threshold: number;
	saturation: number;
	/** A névoa volumétrica da cena, se tiver. */
	air: AirSettings | null;
}

export interface World {
	root: Object3D;
	look: Look;
	/** Os dados da raiz: título, texto e ajustes da cena. */
	props: Props;
	camera: NodeData;
	/** Corpos rígidos e sólidos, para quem tiver física. */
	bodies: { object: Object3D; data: NodeData }[];
	sun: DirectionalLight | null;
	/** Todas as luzes direcionais. */
	suns: DirectionalLight[];
}

const srgb = (c: Rgb): Color => new Color().setRGB(c[0], c[1], c[2], SRGBColorSpace);
const linear = (c: Rgb, k = 1): Node => { const v = srgb(c); return vec3(v.r * k, v.g * k, v.b * k); };
const num = (p: Props, k: string, or: number): number => (p[k] as number | undefined) ?? or;

// ---------------------------------------------------------------- céu

const sstep = (a: number, b: number, x: Node): Node => { const t: Node = ((float as Node)(x)).sub(a).div(b - a).clamp(0, 1); return t.mul(t).mul(float(3).sub(t.mul(2))); };

/** shaders/sky/night_sky.gdshader: crepúsculo, brasa no horizonte, estrelas e lua. */
function nightSky(): Node {
	const dir: Node = normalize(normalWorldGeometry);
	const h = dir.y;
	let c: Node = mix(vec3(0.05, 0.04, 0.05), vec3(0.004, 0.006, 0.014), sstep(-0.05, 0.55, h));
	const flat: Node = normalize(dir.xz.add(vec2(1e-6)));
	c = c.add(vec3(0.16, 0.045, 0.012).mul(sstep(0.25, -0.05, h)).mul((max(dot(flat, vec2(0.85, 0.52)), 0) as Node).pow(6)));
	const g = dir.mul(220);
	const luck: Node = (fract as Node)(((sin as Node)((dot as Node)(floor(g), vec3(12.9898, 78.233, 37.719)))).mul(43758.5453));
	const star = sstep(0.16, 0, length((fract(g) as Node).sub(0.5))).mul(sstep(0.985, 1, luck)).mul(sstep(0.02, 0.3, h));
	c = c.add(vec3(0.9, 0.95, 1).mul(star).mul(1.6));
	const m: Node = dot(dir, normalize(vec3(-0.55, 0.5, -0.67)));
	c = c.add(vec3(0.75, 0.85, 1).mul(sstep(0.9993, 0.9996, m)).mul(3));
	c = c.add(vec3(0.1, 0.13, 0.2).mul((max(m, 0) as Node).pow(90)));
	return c.add(vec3(0.02, 0.03, 0.05).mul((max(m, 0) as Node).pow(8)));
}

/** O ProceduralSkyMaterial do Godot. */
function daySky(p: Props, sun: DirectionalLight | null): Node {
	const get = (k: string, or: Rgb): Node => linear((p[k] as Rgb | undefined) ?? or);
	const dir: Node = normalize(normalWorldGeometry);
	const angle: Node = dir.y.clamp(-1, 1).acos();
	const curve = (c: Node, k: number): Node => float(1).sub((float(1).sub(c.clamp(0, 1)) as Node).pow(1 / k)).clamp(0, 1);
	let sky: Node = mix(get('sky_horizon_color', [0.64625, 0.65575, 0.67075]), get('sky_top_color', [0.385, 0.454, 0.55]), curve(float(1).sub(angle.div(Math.PI / 2)), num(p, 'sky_curve', 0.15)));
	if (sun) {
		const to = new Vector3().subVectors(sun.position, sun.target.position).normalize();
		const away: Node = (dot(dir, vec3(to.x, to.y, to.z)) as Node).clamp(-1, 1).acos();
		const wide = MathUtils.degToRad(num(p, 'sun_angle_max', 30));
		const size = 0.0047;
		const e = sun.intensity / Math.PI;
		const light = vec3(sun.color.r * e, sun.color.g * e, sun.color.b * e);
		sky = away.lessThan(size).select(light, away.lessThan(wide).select(mix(light, sky, curve(away.sub(size).div(wide - size), num(p, 'sun_curve', 0.15))), sky));
	}
	const ground: Node = mix(get('ground_horizon_color', [0.64625, 0.65575, 0.67075]), get('ground_bottom_color', [0.2, 0.169, 0.133]), curve(angle.sub(Math.PI / 2).div(Math.PI / 2), num(p, 'ground_curve', 0.02)));
	return (mix as Node)(ground, sky, step(0, dir.y));
}

function environment(scene: Scene, e: Props, sun: DirectionalLight | null): Look {
	const energy = num(e, 'background_energy_multiplier', 1);
	const sky = (e['sky'] as { sky_material?: Props } | undefined)?.sky_material;
	if (e['background_mode'] === 2 && sky) scene.backgroundNode = (sky['type'] === 'ShaderMaterial' ? nightSky() : daySky(sky, sun)).mul(energy);
	else scene.background = srgb((e['background_color'] as Rgb | undefined) ?? [0, 0, 0]);

	// a intensidade do three.js é π vezes a energia do Godot
	const strength = num(e, 'ambient_light_energy', 1) * Math.PI;
	if (e['ambient_light_source'] === 2) scene.add(new AmbientLight(srgb((e['ambient_light_color'] as Rgb | undefined) ?? [0, 0, 0]), strength));
	else if (sky) {
		const mean = (a: Rgb, b: Rgb, k: number) => srgb(a).lerp(srgb(b), k);
		scene.add(new HemisphereLight(mean(sky['sky_horizon_color'] as Rgb, sky['sky_top_color'] as Rgb, 0.65), mean(sky['ground_horizon_color'] as Rgb, sky['ground_bottom_color'] as Rgb, 0.8), strength * energy));
	}
	if (e['fog_enabled']) {
		const k = num(e, 'fog_light_energy', 1);
		const c = srgb((e['fog_light_color'] as Rgb | undefined) ?? [0.518, 0.553, 0.608]).multiplyScalar(k);
		(scene as unknown as { fogNode: Node }).fogNode = fog(color(c), (length(positionView) as Node).mul(-num(e, 'fog_density', 0.01)).exp().oneMinus());
	}
	const a = srgb((e['volumetric_fog_albedo'] as Rgb | undefined) ?? [1, 1, 1]);
	const air = e['volumetric_fog_enabled'] ? { density: num(e, 'volumetric_fog_density', 0.05), reach: num(e, 'volumetric_fog_length', 64), albedo: [a.r, a.g, a.b] as Rgb } : null;
	return { air, exposure: num(e, 'tonemap_exposure', 1), bloom: num(e, 'glow_intensity', 0.3), threshold: num(e, 'glow_hdr_threshold', 1), saturation: num(e, 'adjustment_saturation', 1) };
}

// ---------------------------------------------------------------- malhas e materiais

const scenery = (path: string): string => `${import.meta.env.BASE_URL}scenery/${path.replace(/^assets\//, '').replace(/\.(png|jpg)$/, '.webp')}`;

function material(server: AnyFireServer, m: Props): MeshStandardMaterial {
	const load = (k: string, isColour = false): Texture | null => {
		if (!m[k]) return null;
		const t = server.assets.picture(scenery(m[k] as string), isColour);
		t.wrapS = t.wrapT = RepeatWrapping;
		t.anisotropy = 8;
		return t;
	};
	const orm = load('orm_texture');
	const out = new MeshStandardMaterial({
		color: srgb((m['albedo_color'] as Rgb | undefined) ?? [1, 1, 1]), map: load('albedo_texture', true), normalMap: m['normal_enabled'] ? load('normal_texture') : null,
		aoMap: orm, roughnessMap: orm, metalnessMap: orm, roughness: orm ? 1 : num(m, 'roughness', 1), metalness: orm ? 1 : num(m, 'metallic', 0),
	});
	out.normalScale.setScalar(num(m, 'normal_scale', 1));
	out.shadowSide = out.side;
	return out;
}

/** O triplanar do mundo do Godot: como nada disto se move, basta gravar o uv de cada vértice uma vez. */
function worldUv(mesh: Mesh, scale: number): void {
	mesh.updateWorldMatrix(true, false);
	const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
	const [p, n, uv] = [g.getAttribute('position'), g.getAttribute('normal'), g.getAttribute('uv')];
	const [at, up] = [new Vector3(), new Vector3()];
	const turn = new Matrix4().extractRotation(mesh.matrixWorld);
	for (let i = 0; i < p.count; i += 3) {
		up.fromBufferAttribute(n, i).applyMatrix4(turn);
		for (let k = i; k < i + 3; k++) {
			at.fromBufferAttribute(p, k).applyMatrix4(mesh.matrixWorld).multiplyScalar(scale);
			if (Math.abs(up.y) > 0.7) uv.setXY(k, at.x, -at.z);
			else if (Math.abs(up.x) > 0.7) uv.setXY(k, at.z, at.y);
			else uv.setXY(k, at.x, at.y);
		}
	}
	mesh.geometry = g;
}

function geometry(m: Props): BufferGeometry {
	const size = (m['size'] as number[] | undefined) ?? [];
	switch (m['type']) {
		case 'PlaneMesh': return new PlaneGeometry(size[0] ?? 2, size[1] ?? 2, num(m, 'subdivide_width', 0) + 1, num(m, 'subdivide_depth', 0) + 1).rotateX(-Math.PI / 2);
		case 'BoxMesh': return new BoxGeometry(size[0] ?? 1, size[1] ?? 1, size[2] ?? 1);
		case 'CylinderMesh': return new CylinderGeometry(num(m, 'top_radius', 0.5), num(m, 'bottom_radius', 0.5), num(m, 'height', 2), num(m, 'radial_segments', 64));
		default: return new SphereGeometry(num(m, 'radius', 0.5), 48, 24);
	}
}

/** scripts/demos/espalhar.gd: cópias de um modelo num disco, com um círculo limpo no meio. */
async function scatter(server: AnyFireServer, p: Props): Promise<Object3D> {
	const source = await server.assets.model(scenery(p['source'] as string));
	let blade: Mesh | null = null;
	source.traverse((o) => { if ((o as Mesh).isMesh) blade ??= o as Mesh; });
	const { geometry: g, material: m } = blade as unknown as Mesh<BufferGeometry, MeshStandardMaterial>;
	const mat = m.clone();
	if (p['tint']) mat.color.multiply(srgb(p['tint'] as Rgb));
	const count = num(p, 'count', 1000);
	const out = new InstancedMesh(g, mat, count);
	const rnd = MathUtils.seededRandom;
	rnd(11);
	const [q, at, size, place] = [new Quaternion(), new Vector3(), new Vector3(), new Matrix4()];
	for (let i = 0; i < count; i++) {
		// mais denso perto do meio, onde a câmera olha
		const r = MathUtils.lerp(num(p, 'clear_radius', 0), num(p, 'radius', 10), rnd() ** 0.65);
		const a = rnd() * Math.PI * 2;
		const k = 0.6 + rnd() * 0.75;
		q.setFromAxisAngle(size.set(0, 1, 0), rnd() * Math.PI * 2);
		out.setMatrixAt(i, place.compose(at.set(Math.cos(a) * r, 0, Math.sin(a) * r), q, size.set(k, k * (0.7 + rnd() * 0.5), k)));
	}
	out.receiveShadow = true;
	out.castShadow = false;
	// Um tufo tapa o outro, e cada camada escondida pagaria a conta de todas as luzes. Primeiro só a
	// profundidade, um fio atrás; depois a cor, só do que ficou à vista. (O Godot faz isso com a cena inteira.)
	const first = new InstancedMesh(g, new MeshBasicMaterial({ map: m.map, alphaTest: m.alphaTest, side: m.side, colorWrite: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }), count);
	first.instanceMatrix = out.instanceMatrix;
	first.renderOrder = -1;
	mat.depthWrite = false;
	return new Group().add(first, out);
}

// ---------------------------------------------------------------- a cena

export async function createWorld(id: keyof typeof data.scenes, scene: Scene, server: AnyFireServer): Promise<World> {
	const tree = data.scenes[id] as unknown as NodeData;
	const bodies: World['bodies'] = [];
	let camera: NodeData | null = null;
	let sky: Props = {};
	let sun: DirectionalLight | null = null;
	const suns: DirectionalLight[] = [];
	const flat: Mesh[] = [];
	const make = async (d: NodeData): Promise<Object3D | null> => {
		const p = (d.props ?? {}) as Props;
		if (d.object) return build(data.objects[d.object as keyof typeof data.objects] as unknown as NodeData, server, { model: scenery, make });
		switch (d.type) {
			case 'WorldEnvironment': sky = p['environment'] as Props; return null;
			case 'OrbitCamera': case 'FreeCamera': camera = d; return null;
			case 'espalhar': return scatter(server, p);
			case 'DirectionalLight3D': {
				const l = new DirectionalLight(srgb((p['light_color'] as Rgb | undefined) ?? [1, 1, 1]), num(p, 'light_energy', 1) * Math.PI);
				const holder = new Group();
				holder.add(l, l.target);
				l.target.position.set(0, 0, -1);
				l.position.set(0, 0, 0);
				if (p['shadow_enabled']) {
					l.castShadow = true;
					l.shadow.mapSize.set(2048, 2048);
					l.shadow.normalBias = 0.03;
					l.shadow.radius = 2.5;
					Object.assign(l.shadow.camera, { left: -16, right: 16, top: 16, bottom: -16, near: 1, far: 90 });
				}
				sun ??= l;
				suns.push(l);
				return holder;
			}
			case 'SpotLight3D': {
				const l = new SpotLight(srgb((p['light_color'] as Rgb | undefined) ?? [1, 1, 1]), num(p, 'light_energy', 1) * Math.PI, num(p, 'spot_range', 5), MathUtils.degToRad(num(p, 'spot_angle', 45)), 0.9, 1);
				const holder = new Group();
				holder.add(l, l.target);
				l.position.set(0, 0, 0);      // (no three.js a luz nasce um metro acima)
				l.castShadow = Boolean(p['shadow_enabled']);
				l.shadow.mapSize.set(1024, 1024);
				l.shadow.normalBias = 0.01;
				l.shadow.radius = 3;
				l.target.position.set(0, 0, -1);
				return holder;
			}
			case 'MeshInstance3D': {
				const m = p['material_override'] as Props;
				const mesh = new Mesh(geometry(p['mesh'] as Props), material(server, m));
				mesh.castShadow = p['cast_shadow'] !== 0;
				mesh.receiveShadow = true;
				if (m['uv1_world_triplanar']) {
					mesh.userData['uvScale'] = (m['uv1_scale'] as number[] | undefined)?.[0] ?? 1;
					flat.push(mesh);
				}
				return mesh;
			}
			case 'StaticBody3D': case 'RigidBody3D': {
				const g = new Group();
				bodies.push({ object: g, data: d });
				return g;
			}
			default: return null;
		}
	};
	const root = await build(tree, server, { model: scenery, make });
	scene.add(root);
	root.updateMatrixWorld(true);
	for (const m of flat) worldUv(m, m.userData['uvScale'] as number);
	// a luz do sol vem de longe, na direção do nó
	if (sun) {
		const l = sun as DirectionalLight;
		const from = new Vector3().setFromMatrixColumn(l.matrixWorld, 2).normalize();
		scene.add(l, l.target);
		l.target.position.set(0, 0, 0);
		l.position.copy(from).multiplyScalar(40);
		l.updateMatrixWorld();
		l.target.updateMatrixWorld();
	}
	return { root, look: environment(scene, sky, sun), props: (tree.props ?? {}) as Props, camera: camera!, bodies, sun, suns };
}

export type { PerspectiveCamera };
