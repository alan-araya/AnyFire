// A mesma prova do godot/tools/anyfire/api.gd: chama cada função assim que o nó nasce e, quando faz
// sentido, antes de ele entrar na cena, que é como quem baixa o pacote usa. Depois troca perfil, modo e
// malha em plena chama, tira nós da cena e os põe de volta, e confere se tudo acaba como deve.
import { BoxGeometry, Group, Mesh, MeshStandardMaterial, MeshStandardNodeMaterial, type Object3D, PerspectiveCamera, Scene, Vector3, WebGPURenderer, Box3 } from 'three/webgpu';
import { vec3 } from 'three/tsl';
import { AnyFire, AnyFireBurnable, AnyFireCollider, AnyFireEmbers, AnyFireExplosion, AnyFireProfile, AnyFireProjectile, AnyFireServer, AnyFireWind, type AnyFireExplosiveBarrel } from 'anyfire';

const out: { ok: boolean; what: string }[] = [];
const check = (what: string, ok: boolean) => { out.push({ ok: Boolean(ok), what }); };

async function run() {
	const errors: string[] = [];
	const renderer = new WebGPURenderer({ powerPreference: 'high-performance' });
	renderer.setSize(640, 360);
	document.body.append(renderer.domElement);
	await renderer.init();
	const { device } = renderer.backend as unknown as { device?: GPUDevice };
	device?.addEventListener('uncapturederror', (e) => errors.push((e as GPUUncapturedErrorEvent).error.message));
	const scene = new Scene();
	const camera = new PerspectiveCamera(75, 16 / 9, 0.05, 4000);
	camera.position.set(0, 3, 12);
	camera.lookAt(0, 1, 0);
	const server = new AnyFireServer(renderer, scene, camera, { assets: '/anyfire/', quality: 'high', ground: 0 });
	void server.prewarm('torch', 2);

	const fires: Record<string, AnyFire> = {};
	const burnables: Record<string, AnyFireBurnable> = {};
	const torch = () => server.prefab('hand_torch');
	let x = -6;
	for (const what of ['play', 'stop', 'extinguish', 'restart'] as const) {
		for (const before of [true, false]) {
			const n = await torch();
			n.position.x = x;
			x += 1.4;
			if (before) n.fire[what]();
			scene.add(n);
			if (!before) n.fire[what]();
			fires[`${what} ${before ? 'antes de entrar' : 'ao entrar'}`] = n.fire;
		}
	}
	const bare = new AnyFire();
	bare.position.set(6, 0, 2);
	scene.add(bare);
	fires['new AnyFire() sem perfil'] = bare;
	const scaled = (label: string, mode: 'volume' | 'card', at: number, how: Vector3, z = 3) => {
		const o = new Group();
		o.position.set(at, 0, z);
		o.scale.copy(how);
		const f = new AnyFire({ profile: 'torch', mode });
		o.add(f);
		scene.add(o);
		fires[label] = f;
	};
	const [zero, one] = [new Vector3(), new Vector3(1, 1, 1)];
	scaled('espelhado (3D)', 'volume', -4, new Vector3(-1, 1, 1));
	scaled('espelhado (2D)', 'card', -2, new Vector3(-1, 1, 1));
	scaled('nasce com escala zero (3D)', 'volume', 0, zero);
	scaled('nasce com escala zero (2D)', 'card', 2, zero);
	scaled('cresce queimando', 'volume', 4, one);
	let ended = 0;
	const unlit = new AnyFire({ emitting: false, freeWhenFinished: true });
	unlit.position.set(8, 0, 3);
	unlit.addEventListener('finished', () => { ended++; });
	scene.add(unlit);

	const box = (name = 'Box') => { const m = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial()); m.name = name; return m; };
	const burnable = (label: string, at: number, o: { mesh?: boolean; fireproof?: string[]; lit?: boolean; before?: (b: AnyFireBurnable) => void } = {}) => {
		const g = new Group();
		g.position.set(at, 0.5, -3);
		if (o.mesh !== false) g.add(box());
		const b = new AnyFireBurnable({ fireproof: o.fireproof ?? [], burningAtStart: o.lit ?? false });
		g.add(b);
		o.before?.(b);
		scene.add(g);
		burnables[label] = b;
		return b;
	};
	scaled('tocha 2D encostada', 'card', 29.6, one, -3);
	burnable('tocha 2D encostada', 30.13).flameContact = 1.5;
	const any = fires['play ao entrar']!;
	for (const q of ['isBurning', 'emission', 'heatRadius', 'heatCentre', 'heatEnd', 'isHot', 'worldSize', 'representation'] as const) any[q]();
	const b = burnable('ignite', -3);
	check('nearestPoint ao nascer mede o objeto', b.nearestPoint(new Vector3(-9, 0.5, -3)).x < -3.3);
	check('nearestSurface ao nascer mede o objeto', b.nearestSurface(new Vector3(-9, 0.5, -3)).x < -3.3);
	const at = b.getWorldPosition(new Vector3());
	b.extinguish(at);
	b.reset();
	b.ignite(at.clone().add(new Vector3(-1, 0, 0)));
	burnable('igniteAll', 0).igniteAll();
	burnable('burningAtStart', 3, { lit: true });
	burnable('sem malha', 6, { mesh: false }).ignite(new Vector3(6, 0.5, -3));
	burnable('tudo à prova de fogo', 9, { fireproof: ['Box'] }).igniteAll();
	burnable('igniteAll antes de entrar', 12, { before: (n) => n.igniteAll() });
	burnable('nasce com escala zero', 15, { before: (n) => n.parent!.scale.set(0, 0, 0) });
	burnable('espelhado', 27, { before: (n) => n.parent!.scale.set(-1, 1, 1) }).igniteAll();
	let burnt = false;
	burnable('até o fim', 18, { lit: true, before: (n) => {
		n.burnTime = 0.4;
		n.emberTime = 0.3;
		n.addEventListener('burntOut', (e) => { burnt = e.consumed > 0.9; });
	} });
	const green = new MeshStandardNodeMaterial();
	green.colorNode = vec3(0, 1, 0);
	burnable('material com nós próprios', 21, { before: (n) => { (n.parent!.children[0] as Mesh).material = green; } }).igniteAll();
	const far = new Group();
	far.position.set(24, 0.5, -3);
	far.add(box());
	scene.add(far);
	const away = new AnyFireBurnable({ target: far });
	scene.add(away);
	away.igniteAll();
	burnables['alvo em outro lugar'] = away;

	let exploded = false;
	let hit = false;
	let behindOver = 0;
	const e = new AnyFireExplosion();
	e.addEventListener('exploded', () => { exploded = true; });
	e.position.set(0, 0.5, 5);
	scene.add(e);
	const behind = new AnyFireExplosion({ size: 0.3, groundFireLife: 1, scorchLife: 2 });
	behind.addEventListener('finished', () => { behindOver++; });
	behind.position.set(0, 0.1, 40);
	scene.add(behind);
	const ball = new AnyFireProjectile();
	ball.addEventListener('hit', () => { hit = true; });
	scene.add(ball);
	ball.launch(new Vector3(-6, 3, 6), new Vector3(9, -3, 0));
	// um barril perto de uma explosão, sem motor de física: tem de ir junto e deixar os cacos
	const barrel = (await server.prefab('explosive_barrel')) as unknown as AnyFireExplosiveBarrel;
	barrel.position.set(2.5, 0, 40);
	let chained = false;
	barrel.addEventListener('exploded', () => { chained = true; });
	scene.add(barrel);
	const near = new AnyFireExplosion({ size: 0.8, groundFires: 0 });
	near.position.set(0.5, 0.1, 40);
	scene.add(near);
	scene.add(new AnyFireWind(), new AnyFireCollider(), new AnyFireEmbers({ fire: any, meshes: [far] }));
	server.wind.set(0.5, 0, 0);
	let threw = '';
	try { await server.prefab('nada' as never); } catch (x) { threw = (x as Error).message; }
	check('prefab que não existe diz quais existem', threw.includes('campfire'));
	try { threw = ''; new AnyFireProfile('nada' as never); } catch (x) { threw = (x as Error).message; }
	check('perfil que não existe diz quais existem', threw.includes('campfire'));
	const same = AnyFireProfile.fromJSON(new AnyFireProfile('arcane', { buoyancy: 6 }).toJSON());
	check('perfil vai e volta em JSON', same.buoyancy === 6 && same.palette === new AnyFireProfile('arcane').palette);

	await server.ready;
	let kept: Mesh | null = null;
	let grownFrom = 0;
	let grownTo = 0;
	const height = (f: AnyFire) => { const g = f._gasBox(new Box3()); return g ? g.max.y - g.min.y : 0; };
	const steps = async (seconds: number) => {
		for (let i = 0; i < Math.round(seconds * 60); i++) {
			server.update(1 / 60);
			if (i % 3) continue;
			renderer.render(scene, camera);
			await device?.queue.onSubmittedWorkDone();
			await new Promise((ok) => setTimeout(ok, 0));
		}
	};
	await steps(0.4);
	const late = burnables['nasce com escala zero']!;
	late.parent!.scale.set(1, 1, 1);
	late.igniteAll();
	for (const k of ['nasce com escala zero (3D)', 'nasce com escala zero (2D)']) fires[k]!.parent!.scale.set(1, 1, 1);
	await steps(2.1);
	for (const [k, f] of Object.entries(fires)) {
		const on = !/^(stop|extinguish)/.test(k);
		// (com a luz medida: um NaN deixaria o fogo "aceso" sem nada na tela)
		check(`${k} ${on ? 'acende' : 'apaga'}`, f.emitting === on && f.isBurning() === on && (f.emission() > 0 || !on));
	}
	for (const [k, n] of Object.entries(burnables)) {
		if (k === 'até o fim' || k === 'tocha 2D encostada') continue;       // cedo ou tarde demais para este instante: conferidos depois
		if (k === 'sem malha' || k === 'tudo à prova de fogo') check(`${k}: não queima nem gera chama`, n.burning === 0 && n.consumed === 0 && !n.fire?.emitting);
		else check(`${k} queima`, n.burning > (k === 'ignite' ? 0 : 0.5));
	}
	check('fogo nunca aceso continua lá, sem avisar o fim', unlit.parent === scene && ended === 0);
	check('a explosão avisa', exploded);
	check('a bola de fogo bate no chão', hit);
	check('o barril perto da explosão vai junto', chained && barrel.parent === null);

	// trocas em plena chama: perfil, modo, malha nova, nó ou alvo liberado, nó que sai da cena e volta
	fires['play ao entrar']!.profile = 'campfire';
	fires['play antes de entrar']!.mode = 'card';
	(fires['restart antes de entrar']!.parent as Object3D).removeFromParent();
	burnables['igniteAll']!.parent!.removeFromParent();
	burnables['igniteAll']!.dispose();
	const moved = fires['restart ao entrar']!.parent!;
	scene.remove(moved);
	scene.add(moved);
	const crate = burnables['igniteAll antes de entrar']!.parent!;
	scene.remove(crate);
	server.update(1 / 60);
	scene.add(crate);
	const again = burnables['burningAtStart']!;
	const top = box('Top');
	top.position.y = 3;
	again.parent!.add(top);
	again.build();
	far.removeFromParent();
	const spent = burnables['espelhado']!;
	kept = spent.parent!.children[0] as Mesh;
	const charred = kept.material;
	spent.dispose();
	fires['espelhado (3D)']!.visible = false;
	const grown = fires['cresce queimando']!;
	grownFrom = height(grown);
	grown.parent!.scale.set(2, 2, 2);
	await steps(2);
	grownTo = height(grown);
	check('perfil trocado em plena chama', fires['play ao entrar']!.isBurning());
	check('cena tirada e posta de volta', fires['restart ao entrar']!.isBurning());
	check('objeto em chamas tirado e posto de volta', burnables['igniteAll antes de entrar']!.burning > 0.5);
	const whole = again.worldBox(new Box3());
	check('build() de novo mede a malha que entrou', whole.max.y - whole.min.y > 3.5);
	check('build() de novo volta a queimar', again.burning > 0.3);
	check('alvo fora da cena: as chamas param', !away.fire?.emitting);
	const hidden = fires['espelhado (3D)']!;
	check('escondido: sem luz nem calor', hidden.emission() === 0 && !hidden.isHot() && hidden.representation() === 'asleep');
	check('tocha 2D encostada acende o objeto', burnables['tocha 2D encostada']!.burning > 0);
	check('nó liberado: o objeto fica como novo', kept.material !== charred);
	check('cresce queimando: continua aceso', grown.emission() > 0);
	check('cresce queimando: a caixa acompanha', server.fallback || Math.abs(grownTo / grownFrom - 2) < 0.15);
	for (let i = 0; i < 12 && !(burnt && behind.parent === null); i++) await steps(1);
	check('queima até o fim e avisa (burntOut)', burnt);
	check('explosão atrás da câmera: avisa o fim uma vez e some', behindOver === 1 && behind.parent === null);
	check('os cacos do barril caem no chão', scene.children.some((o) => /^Piece/.test(o.name) && o.position.y > -0.05 && o.position.y < 1.2));
	// (a câmera ganhou o ouvinte do som)
	server.dispose();
	renderer.render(scene, camera);
	check('dispose() tira tudo da cena', !scene.children.includes(server.root) && fires['play ao entrar']!.representation() === 'asleep');
	const second = new AnyFireServer(renderer, scene, camera, { assets: '/anyfire/', quality: 'low', sound: false });
	await second.ready;
	for (let i = 0; i < 30; i++) second.update(1 / 60);
	renderer.render(scene, camera);
	await device?.queue.onSubmittedWorkDone();
	check('outro servidor na mesma cena reacende os fogos', second.all.length > 5 && second.report().volumes + second.report().cards > 0);
	second.dispose();
	check('a GPU não reclamou de nada', errors.length === 0);
	return { out, errors: [...new Set(errors)].slice(0, 4) };
}
Object.assign(window, { run });
