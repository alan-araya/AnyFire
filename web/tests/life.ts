// Idas e vindas: fogo que apaga, some, é liberado dentro de um evento, muda de servidor, fica em pausa
// ou é clonado. Cada item nasceu de um defeito que existiu. Usa o que é interno do pacote para olhar
// por dentro (faíscas na tela, camadas das chamas 2D, o que o three.js guardou).
import {
	AmbientLight, AudioListener, BoxGeometry, Group, Mesh, MeshBasicMaterial, MeshLambertMaterial, MeshStandardMaterial, type Object3D, PerspectiveCamera, Raycaster, Scene, Sprite, Vector3, WebGPURenderer,
} from 'three/webgpu';
import RAPIER from '@dimforge/rapier3d-compat';
import { AnyFire, AnyFireBurnable, AnyFireCollider, AnyFireEmbers, AnyFireExplosion, AnyFireExplosiveBarrel, AnyFireProfile, AnyFireProjectile, AnyFireServer, AnyFireWind, discard, type ServerOptions } from 'anyfire';
import { RapierPhysics } from 'anyfire/rapier';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Inside = any;
const out: { ok: boolean; what: string }[] = [];
const check = (what: string, ok: boolean, note: unknown = '') => { out.push({ ok: Boolean(ok), what: ok ? what : `${what} ${note === '' ? '' : `(${typeof note === 'string' ? note : JSON.stringify(note)})`}` }); };
const box = (material = new MeshStandardMaterial() as Mesh['material']) => new Mesh(new BoxGeometry(1, 1, 1), material);
const at = <T extends Object3D>(o: T, x: number, y = 0, z = 0): T => { o.position.set(x, y, z); return o; };

let renderer: WebGPURenderer;
let device: GPUDevice | undefined;

/** Uma cena só para um item, com o seu servidor. */
class World {
	readonly scene = new Scene();
	readonly camera = new PerspectiveCamera(60, 16 / 9, 0.05, 4000);
	readonly server: AnyFireServer;

	constructor(options: ServerOptions = {}) {
		at(this.camera, 0, 1.5, 6);
		this.scene.add(new AmbientLight(0xffffff, 0.2));
		this.server = new AnyFireServer(renderer, this.scene, this.camera, { assets: '/anyfire/', quality: 'low', ground: 0, sound: false, ...options });
	}

	static async open(options: ServerOptions = {}): Promise<World> {
		const w = new World(options);
		await w.server.ready;
		return w;
	}

	add<T extends Object3D>(o: T): T {
		this.scene.add(o);
		return o;
	}

	/** Anda com passo fixo; desenha um quadro em três. */
	async run(seconds: number, each: (i: number) => void = () => {}): Promise<void> {
		for (let i = 0; i < Math.round(seconds * 60); i++) {
			this.server.update(1 / 60);
			each(i);
			if (i % 3) continue;
			this.draw();
			await breath();
		}
	}

	draw(): void {
		renderer.render(this.scene, this.camera);
	}

	/** Faíscas que ainda aparecem. */
	async sparks(): Promise<number> {
		const pool = this.server.sparks as Inside;
		const { top } = pool;
		let data: Float32Array = pool.picture;
		if (device) {
			const size = pool.picture.width * 16;
			const read = device.createBuffer({ size: size * pool.picture.height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
			const e = device.createCommandEncoder();
			e.copyTextureToBuffer({ texture: pool.picture }, { buffer: read, bytesPerRow: size }, [pool.picture.width, pool.picture.height, 1]);
			device.queue.submit([e.finish()]);
			await read.mapAsync(GPUMapMode.READ);
			data = new Float32Array(read.getMappedRange().slice(0));
			read.destroy();
		}
		let n = 0;
		for (let i = 0; i < top; i++) if (data[i * 16 + 3]! > 0) n++;
		return n;
	}

	close(): void {
		this.server.dispose();
	}
}

async function breath(): Promise<void> {
	await device?.queue.onSubmittedWorkDone();
	await new Promise((ok) => setTimeout(ok, 0));
}

/** O que o three.js guarda para desenhar cada malha. */
const kept = (): number => (renderer as Inside)._objects?._renderObjects.size ?? 0;

type Item = () => Promise<void>;
const items: Record<string, Item> = {
	async 'faíscas'() {
		const w = await World.open();
		const p = new AnyFireProfile('torch', { sparks: 60, sparkLife: 1 });
		const [a, b, c] = [-1.5, 0, 1.5].map((x) => w.add(at(new AnyFire({ profile: p, size: 2 }), x))) as [AnyFire, AnyFire, AnyFire];
		await w.run(1.5);
		const lit = await w.sparks();
		a.extinguish();
		await w.run(0.2);
		const some = await w.sparks();
		await w.run(1.5);
		const after = await w.sparks();
		check('apagado de vez: as faíscas caem até o fim e somem', lit > 60 && some > lit * 0.6 && after < lit * 0.8, { lit, some, after });
		b.visible = false;
		await w.run(0.1);
		const hidden = await w.sparks();
		check('escondido: as faíscas somem junto', hidden < after * 0.75, { after, hidden });
		c.removeFromParent();
		b.removeFromParent();
		a.play();
		await w.run(0.05);
		const gone = await w.sparks();
		check('tirado da cena: as faíscas somem junto', gone < hidden * 0.5, { hidden, gone });
		w.close();
	},

	async 'o que fica para trás'() {
		const w = await World.open({ ground: 0 });
		await w.server.prewarm('explosion', 1, 0.4);
		const boom = async () => {
			const e = w.add(at(new AnyFireExplosion({ size: 0.4, groundFireLife: 1, scorchLife: 1 }), 0, 0.1));
			for (let i = 0; i < 14 && e.parent; i++) await w.run(1);
			return e.parent === null;
		};
		const ended = await boom();
		const before = kept();
		const again = (await boom()) && (await boom());
		await w.run(0.2);
		check('três explosões acabam', ended && again);
		check('cada explosão leva embora o que o three.js guardou dela', kept() <= before + 1, { antes: before, depois: kept() });
		const t = w.add(new AnyFire('torch'));
		await w.run(0.3);
		const one = kept();
		for (let i = 0; i < 5; i++) {
			w.scene.remove(t);
			await w.run(0.1);
			w.scene.add(t);
			await w.run(0.1);
		}
		check('a tocha que sai e volta também', kept() <= one + 1, { antes: one, depois: kept() });
		const hand = async () => { const h = await w.server.prefab('hand_torch'); w.add(at(h, 1)); await w.run(0.2); return h; };
		discard(await hand());
		await w.run(0.1);
		const clean = kept();
		for (let i = 0; i < 3; i++) discard(await hand());
		await w.run(0.1);
		check('discard() de um prefab leva também o modelo', kept() <= clean, { antes: clean, depois: kept() });
		w.close();
	},

	async 'chamas 2D divididas'() {
		const w = await World.open();
		if (w.server.fallback) return w.close();
		const list = Array.from({ length: 12 }, (_, i) => w.add(at(new AnyFire({ profile: 'torch', mode: 'card' }), (i - 5.5) * 0.7)));
		await w.run(2);
		const cards = w.server.cards!;
		const own = list.map((f) => cards.isOwner(f._card, f));
		const guest = list.findIndex((_, i) => !own[i]);
		const owner = list.findIndex((f, i) => own[i] && cards.slot(f._card).users.length > 1);
		check('tochas iguais e paradas dividem quatro chamas', cards.used === 4 && guest >= 0 && owner >= 0, cards.used);
		const over: number[] = [];
		list.forEach((f, i) => f.addEventListener('finished', () => { over.push(i); }));
		const mates = cards.slot(list[owner]!._card).users.filter((f) => f !== list[owner] && f !== list[guest]);
		const level = mates.map((f) => f.emission());
		const was = list[guest]!.emission();
		list[guest]!.stop();
		list[owner]!.stop();
		let lowest = Infinity;
		let fading = 0;
		// (a fumaça leva uns 3,4 s para sumir, dividindo ou não)
		await w.run(4.5, (i) => {
			lowest = Math.min(lowest, ...mates.map((f, k) => f.emission() / level[k]!));
			if (i === 2) fading = list[guest]!.emission() / was;
		});
		check('stop() de uma delas: a chama morre aos poucos', fading > 0.3 && fading < 1.6, fading);
		check('stop() de uma delas: só ela acaba, e avisa', over.length === 2 && over.includes(guest) && over.includes(owner) && !list[guest]!.isBurning() && !list[owner]!.isBurning(), over);
		check('as que dividiam a chama nem percebem', mates.length > 0 && lowest > 0.35, lowest);
		const rest = list.filter((_, i) => i !== guest && i !== owner);
		const dim = rest.find((f) => cards.slot(f._card).users.length > 1)!;
		const others = cards.slot(dim._card).users.filter((f) => f !== dim);
		dim.intensity = 0.25;
		await w.run(1.5);
		check('intensidade de uma só: as outras seguem iguais', dim.emission() < others[0]!.emission() * 0.75 && cards.slot(dim._card).users.length === 1, [dim.emission(), others[0]!.emission()]);
		for (const f of rest) f.intensity = 0.6;
		await w.run(0.5);
		const many = cards.used;
		for (const f of rest) f.emitting = false;
		await w.run(4.5);
		check('mudou em todas ao mesmo tempo: continuam dividindo', many <= 6, many);
		check('apagadas todas juntas: todas acabam', over.length === 12 && cards.used === 0, over.length);
		w.close();
	},

	async 'sem camada livre'() {
		const w = await World.open();
		if (w.server.fallback) return w.close();
		const cards = w.server.cards!;
		cards.max = 4;
		const late = Array.from({ length: 6 }, (_, i) => w.add(at(new AnyFire({ profile: 'torch', mode: 'card' }), i, 0, -2)));
		await w.run(1);
		const last = late.find((f) => !cards.isOwner(f._card, f))!;
		last.stop();
		await w.run(1.5);
		check('sem camada livre para se separar: apaga mesmo assim', !last.isBurning() && last.representation() === 'asleep', last.emission());
		w.close();
	},

	async 'som'() {
		const w = await World.open({ sound: true });
		const f = w.add(new AnyFire({ profile: 'campfire', loopSound: 'campfire_loop' }));
		for (let i = 0; i < 40 && !w.server.sounds.voices; i++) await w.run(0.2);
		check('a fogueira é ouvida', w.server.sounds.voices === 1);
		w.server.sounds.enabled = false;
		await w.run(0.1);
		check('sounds.enabled = false cala na hora', f._sound.voice === null && w.server.sounds.voices === 0);
		w.server.sounds.enabled = true;
		await w.run(0.2);
		const back = f._sound.voice !== null;
		f.loopSound = null;
		await w.run(0.1);
		check('loopSound = null cala o laço', back && f._sound.voice === null);
		w.close();
		check('o ouvinte sai da câmera com o servidor', w.camera.children.length === 0);

		const ear = new AudioListener();
		const far = new World({ sound: true, listener: ear });
		far.add(at(ear as Object3D, 0, 1, 1));
		at(far.camera, 0, 1.5, 90);
		await far.server.ready;
		far.add(new AnyFire({ profile: 'campfire', loopSound: 'campfire_loop' }));
		far.server.sounds.volume = 0.25;
		for (let i = 0; i < 40 && !far.server.sounds.voices; i++) await far.run(0.2);
		check('listener do jogo: a distância é a dele, não a da câmera', far.server.sounds.voices === 1);
		check('listener do jogo: sounds.volume vale', (far.server.sounds as Inside).bus.gain.value === 0.25 && ear.getMasterVolume() === 1);
		far.close();
		check('listener do jogo: fica onde estava', ear.parent === far.scene);
	},

	async 'liberado dentro de um evento'() {
		const w = await World.open();
		const p = new AnyFireProfile('campfire', { duration: 0.3, release: 0.05 });
		const mine = w.add(at(new AnyFire({ profile: p, mode: 'volume' }), 2));
		mine.addEventListener('stopped', () => { mine.dispose(); });
		const b = w.add(at(new AnyFire({ profile: 'torch', mode: 'card' }), 1));
		const a = new AnyFire({ profile: p, mode: 'card' });
		a.addEventListener('finished', () => { b.dispose(); });
		w.add(a);
		for (let i = 0; i < 12 && b.parent; i++) await w.run(0.5);
		await w.run(0.2);
		const r = w.server.report();
		check('fogo que se libera ao parar, ou é liberado por outro: nada fica na tela', b.parent === null && r.fires === 1 && r.volumes === 0 && r.cards === 0, r);

		const g = w.add(new Group());
		g.add(box());
		const burn = new AnyFireBurnable({ burnTime: 0.3, emberTime: 0.2, burningAtStart: true });
		g.add(burn);
		w.add(at(new AnyFire({ profile: 'torch', mode: 'volume' }), 3));
		let done = false;
		burn.addEventListener('burntOut', () => { done = true; burn.dispose(); });
		// (leva de 9 a 11 s)
		for (let i = 0; i < 40 && !done; i++) await w.run(0.5);
		await w.run(0.2);
		check('objeto que se libera no próprio burntOut', done && w.server.burnables.length === 0);
		w.close();
	},

	async 'outro servidor'() {
		const first = await World.open();
		const crate = first.add(new Group());
		const mesh = box();
		const own = mesh.material;
		crate.add(mesh);
		const burn = new AnyFireBurnable();
		crate.add(burn);
		burn.igniteAll();
		await first.run(1);
		const before = burn.burning;
		first.close();
		check('servidor encerrado: o objeto volta a ser como era', before > 0.5 && burn.burning === 0 && mesh.material === own);
		const second = await World.open();
		second.add(crate);
		await second.run(0.2);
		const calm = burn.burning === 0 && !burn.fire;
		burn.igniteAll();
		await second.run(1);
		check('o mesmo objeto queima de novo no segundo servidor', calm && burn.burning > 0.5 && burn.fire!.emission() > 0, burn.burning);
		second.close();
	},

	async 'depois de um quadro muito longo'() {
		const w = await World.open();
		w.add(new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial()));
		const e = w.add(at(new AnyFireExplosion({ size: 0.4, scorchLife: 1, groundFireLife: 3 }), 0, 0.1));
		const quick = w.add(at(new AnyFireExplosion({ size: 0.4, scorchLife: 1, groundFireLife: 0.2 }), 4, 0.1));
		const barrel = w.add(at(new AnyFireExplosiveBarrel({ fuse: 2.5, debris: null }), 30));
		barrel.add(box());
		w.add(at(new AnyFire({ profile: 'campfire', size: 2 }), 30));
		let hit: Vector3 | null = null;
		await w.run(1.6);
		const ball = new AnyFireProjectile({ fall: 9.8, impact: null });
		ball.addEventListener('hit', (h) => { hit = h.hit.point; });
		w.add(ball);
		ball.launch(new Vector3(0, 2, -20), new Vector3(20, 0, 0));
		await w.run(0.05);
		w.server.update(20);
		await w.run(0.2);
		check('barril no fogo: o tempo em segundo plano não conta', barrel.parent !== null);
		for (let i = 0; i < 16 && (e.parent || quick.parent); i++) await w.run(1);
		check('explosão com um quadro de 20 s no meio acaba e some', e.parent === null);
		check('fogo de chão de vida curta demais: a explosão acaba e some', quick.parent === null);
		// (cai 2 m em 0,64 s: uns 13 m)
		check('bola de fogo cai onde cairia', hit !== null && Math.abs((hit as Vector3).x - 12.8) < 1.5, hit);
		w.close();
	},

	async 'materiais'() {
		const w = await World.open();
		const [lambert, basic] = [new MeshLambertMaterial({ emissive: 0x112233 }), new MeshBasicMaterial()];
		const crates = [lambert, basic].map((m, i) => {
			const g = w.add(at(new Group(), i * 2 - 1, 0.5));
			g.add(box(m));
			const b = new AnyFireBurnable();
			g.add(b);
			b.igniteAll();
			return b;
		});
		let threw = '';
		try { await w.run(1); } catch (x) { threw = (x as Error).message; }
		check('Lambert e Basic queimam na mesma cena', threw === '' && crates.every((b) => b.burning > 0.5), threw);
		const other = new MeshStandardMaterial();
		const mesh = crates[0]!.parent!.children[0] as Mesh;
		const copy = crates[1]!.parent!.clone();
		mesh.material = other;
		crates[0]!.dispose();
		check('material trocado pelo jogo fica', mesh.material === other);
		at(w.add(copy), 0, 0.5, -3);
		await w.run(0.3);
		const twin = copy.children[1] as AnyFireBurnable;
		check('o clone de um objeto em chamas nasce novo', twin.burning === 0 && twin.target === copy);
		twin.dispose();
		check('e volta ao material de origem, não ao que queima', (copy.children[0] as Mesh).material === basic);
		w.close();
	},

	async 'propriedades em plena chama'() {
		const w = await World.open({ quality: 'medium' });
		const f = w.add(new AnyFire({ profile: 'torch', mode: 'volume' }));
		await w.run(1);
		const cells = w.server.report().cells;
		const lit = f._lights.some((l) => l.energy > 0.01);
		f.lightEnabled = false;
		await w.run(0.3);
		check('lightEnabled = false apaga a luz do fogo 3D', lit && f._lights.length === 0);
		f.detailScale = 1.5;
		await w.run(0.3);
		check('detailScale refaz a grade do fogo 3D', w.server.fallback || w.server.report().cells > cells * 1.8, [cells, w.server.report().cells]);
		f.parent!.scale.set(1, 1, 1);
		const flat = w.add(at(new Group(), 2));
		const jet = new AnyFire({ profile: 'flamethrower', mode: 'volume' });
		flat.add(jet);
		flat.scale.set(1, 0, 1);
		await w.run(0.2);
		const none = jet.emission() === 0 && jet.representation() === 'asleep';
		flat.scale.set(1, 1, 1);
		await w.run(1);
		check('achatado até sumir: não queima, e volta', none && jet.emission() > 0 && Number.isFinite(jet.emission()), jet.emission());
		flat.scale.set(0, 0, 0);
		await w.run(0.1);
		check('escala zero: deixa de aquecer', jet.emission() === 0 && w.server.heatAt(jet.getWorldPosition(new Vector3())) < 1);
		const wind = w.add(new AnyFireWind());
		await w.run(0.05);
		const blows = w.server.windy;
		wind.visible = false;
		await w.run(0.05);
		check('vento escondido não é vento', blows && !w.server.windy);
		w.close();
	},

	async 'orçamento de células'() {
		const w = await World.open({ quality: 'high', maxCells: 1.2e6 });
		for (let i = 0; i < 6; i++) w.add(at(new AnyFire({ profile: 'campfire', mode: 'volume' }), (i - 2.5) * 2));
		await w.run(0.3);
		const { cells, volumes } = w.server.report();
		check('seis fogueiras de uma vez respeitam maxCells', w.server.fallback || (volumes === 6 && cells < 2.2e6), { cells, volumes });
		w.close();
	},

	async 'explosão que sai e volta'() {
		const w = await World.open();
		let booms = 0;
		const e = new AnyFireExplosion({ size: 0.4, scorchLife: 1, groundFireLife: 1, freeWhenFinished: false });
		e.addEventListener('exploded', () => { booms++; });
		w.add(at(e, 0, 0.1));
		await w.run(0.3);
		w.scene.remove(e);
		await w.run(0.1);
		e.explode();
		w.add(e);
		await w.run(0.3);
		check('explode() fora da cena vale quando ela volta', booms === 2, booms);
		const cut = w.add(at(new AnyFireExplosion({ size: 0.4 }), 3, 0.1));
		await w.run(0.3);
		w.scene.remove(cut);
		await w.run(0.1);
		w.add(cut);
		await w.run(0.1);
		check('interrompida no meio: ao voltar, acaba e some', cut.parent === null);
		let felt = 0;
		const npc = Object.assign(new Group(), { onBlast: (_: Vector3, power: number) => { felt = power; } });
		w.add(at(npc, 0, 0, 1));
		w.add(at(new AnyFireExplosion({ size: 1 }), 0, 0.1));
		await w.run(0.05);
		check('onBlast de um objeto do jogo, sem motor de física', felt > 0.1, felt);
		w.close();
	},

	async 'em pausa'() {
		const w = await World.open();
		const a = w.add(new AnyFire({ profile: 'torch', mode: 'card', shareCards: false }));
		w.add(at(new AnyFire({ profile: 'torch', mode: 'volume' }), 1.5));
		await w.run(1);
		const lamps = () => w.server.root.children.filter((o) => 'isPointLight' in o && (o as Inside).intensity > 0).length;
		const shown = () => w.server.root.children.filter((o) => 'isMesh' in o && o.visible).length;
		const before = [lamps(), shown()];
		w.server.paused = true;
		await w.run(0.05);
		const still = [lamps(), shown()];
		w.scene.clear();
		w.scene.add(w.server.root);
		await w.run(0.05);
		check('em pausa, tudo continua à vista', JSON.stringify(before) === JSON.stringify(still) && before[0]! >= 1, [before, still]);
		check('em pausa, o que sai da cena some da tela', lamps() === 0 && shown() === 0, [lamps(), shown()]);
		w.server.paused = false;
		w.add(a);
		await w.run(0.5);
		check('e volta a queimar depois', a.emission() > 0);
		w.close();
	},

	async 'antes de estar pronto'() {
		const w = new World({ quality: 'auto' });
		w.server.quality = 'low';
		await w.server.ready;
		check('quality escolhida logo depois do construtor vale', w.server.quality === 'low', w.server.quality);
		w.close();
		const early = new World({ quality: 'auto', sound: true });
		let failed = '';
		const warm = early.server.prewarm('explosion').catch((x: unknown) => { failed = String(x); });
		await new Promise((ok) => setTimeout(ok, 0));
		early.close();
		await early.server.ready;
		await warm;
		check('dispose() enquanto carrega não deixa nada na câmera', early.camera.children.length === 0);
		check('prewarm() seguido de dispose() não falha', failed === '', failed);
	},

	async 'física'() {
		const w = await World.open();
		const wall = at(box(), 0, 0.5);
		const sprite = at(new Sprite(), 0, 1, 1);
		w.server.solids = [w.scene];
		w.add(wall);
		w.add(sprite);
		const jet = w.add(at(new AnyFire({ profile: 'flamethrower', mode: 'volume' }), 0, 0.5, 3));
		w.add(at(new AnyFire({ profile: 'campfire', mode: 'volume' }), 0, 0, 1.5));
		let threw = '';
		try { await w.run(1); } catch (x) { threw = (x as Error).message; }
		check('solids com a cena inteira, sprite no meio: o jato para na parede', threw === '' && Math.abs(jet.heatEnd().z - 0.5) < 0.6, threw || jet.heatEnd().z);
		const eye = new Raycaster(new Vector3(0, 0.6, 6), new Vector3(0, 0, -1));
		eye.camera = w.camera;
		sprite.removeFromParent();
		w.scene.updateMatrixWorld();
		check('o mouse aponta o objeto atrás do fogo, não o fogo', eye.intersectObject(w.scene, true)[0]?.object === wall, eye.intersectObject(w.scene, true)[0]?.object.name);
		w.close();

		await RAPIER.init();
		const physics = new RapierPhysics(RAPIER, new RAPIER.World({ x: 0, y: -9.81, z: 0 }));
		const r = await World.open({ physics });
		const holder = r.add(at(new Group(), 1));
		holder.rotation.y = 1;
		holder.scale.setScalar(2);
		const barrel = await r.server.prefab('explosive_barrel');
		barrel.debrisLife = 0.4;
		barrel.explosion = null;
		barrel.scale.setScalar(0.5);
		holder.add(barrel);
		await r.run(0.1);
		barrel.explode();
		for (let i = 0; i < 40 && holder.children.length === 0; i++) await r.run(0.02);
		const pieces = [...holder.children];
		const size = pieces[0]?.getWorldScale(new Vector3());
		check('cacos do barril: no tamanho dele, dentro de um pai girado e ampliado', pieces.length > 3 && Math.abs(size!.x - 1) < 0.02 && pieces.every((p) => p.getWorldPosition(new Vector3()).distanceTo(holder.position) < 3), [pieces.length, size]);
		const began = performance.now();
		while (performance.now() - began < 1500 && holder.children.length) {
			physics.world.step();
			physics.sync();
			await r.run(1 / 60);
			await new Promise((ok) => setTimeout(ok, 16));
		}
		check('RapierPhysics.sync() sozinho também recolhe os cacos', holder.children.length === 0 && physics.world.bodies.len() === 0, holder.children.length);
		r.close();
	},

	async 'colisores'() {
		const w = await World.open();
		for (let i = 0; i < 8; i++) w.add(at(new AnyFireCollider({ radius: 0.1 }), Math.cos(i) * 0.9, 0.5, Math.sin(i) * 0.9));
		const middle = w.add(at(new AnyFireCollider({ radius: 0.1 }), 0, 0.5));
		await w.run(0.05);
		const near = w.server.collidersNear(new Vector3(0, 0.5, 0), 1);
		check('os 8 colisores mais próximos, não os 8 primeiros', near.length === 8 && near.includes(middle));
		w.close();
	},

	async 'clones'() {
		const w = await World.open();
		const fire = new AnyFire({ profile: 'candle', size: 2, windScale: 0.3 });
		const wind = new AnyFireWind({ strength: 7 });
		const solid = new AnyFireCollider({ shape: 'box', size: [1, 2, 3] });
		const burn = new AnyFireBurnable({ burnTime: 3, fireproof: ['Ferro'] });
		const embers = new AnyFireEmbers({ energy: 9 });
		const barrel = new AnyFireExplosiveBarrel({ fuse: 9 });
		const boom = new AnyFireExplosion({ size: 0.7, profile: 'explosion', autoplay: false });
		const ball = new AnyFireProjectile({ speed: 5, profile: 'arcane' });
		const twins = [fire, wind, solid, burn, embers, barrel, boom, ball].map((o) => o.clone()) as Inside[];
		check('clone() leva as propriedades', twins[0].size === 2 && twins[0].windScale === 0.3 && twins[1].strength === 7 && twins[2].size[2] === 3 && twins[3].burnTime === 3 && twins[3].fireproof[0] === 'Ferro'
			&& twins[4].energy === 9 && twins[5].fuse === 9 && twins[6].size === 0.7 && twins[7].speed === 5);
		check('clone() não divide listas com o original', twins[2].size !== solid.size && twins[3].fireproof !== burn.fireproof);
		check('clone() de explosão e de bola de fogo: um fogo só, com o perfil certo', twins[6].children.length === 1 && twins[7].children.length === 1 && twins[7].fire.profile === ball.fire.profile && twins[7].children[0] === twins[7].fire);
		const crate = w.add(new Group());
		crate.add(box(), burn);
		await w.run(0.1);
		const other = w.add(at(crate.clone(), 3));
		await w.run(0.05);
		const twin = other.children[1] as AnyFireBurnable;
		twin.igniteAll();
		await w.run(0.6);
		check('o clone de uma caixa queima a si mesmo', twin.target === other && twin.burning > 0.3 && burn.burning === 0);
		const third = w.add(at(new Group(), -3));
		third.add(box(), burn);
		await w.run(0.05);
		burn.igniteAll();
		await w.run(0.6);
		check('o nó posto em outro objeto queima esse outro', burn.target === third && burn.burning > 0.3);
		w.close();
	},

	async 'tochas longe da câmera'() {
		const w = await World.open();
		const p = new AnyFireProfile('torch', { sparks: 30, sparkLife: 1 });
		const list = Array.from({ length: 8 }, (_, i) => w.add(at(new AnyFire({ profile: p, mode: 'card' }), i - 4, 0, -40)));
		await w.run(3.3);
		const turns = (f: AnyFire) => { const r = (f as Inside)._sparks; return r ? r.cycle + r.phase : NaN; };
		const from = list.map(turns);
		await w.run(2);
		const pace = list.map((f, i) => (turns(f) - from[i]! + 65536) % 65536);
		check('as faíscas andam no ritmo certo, mesmo descansando', pace.every((x) => Math.abs(x - 2) < 0.1), pace.map((x) => +x.toFixed(2)));
		w.close();
	},
};

async function run(only: string[] = []) {
	const errors: string[] = [];
	renderer = new WebGPURenderer({ powerPreference: 'high-performance' });
	renderer.setSize(480, 270);
	document.body.append(renderer.domElement);
	await renderer.init();
	({ device } = renderer.backend as unknown as { device?: GPUDevice });
	device?.addEventListener('uncapturederror', (e) => errors.push((e as GPUUncapturedErrorEvent).error.message));
	for (const [name, item] of Object.entries(items)) {
		if (only.length && !only.some((o) => name.includes(o))) continue;
		const seen = errors.length;
		try { await item(); } catch (x) { check(`${name}: parou no meio`, false, (x as Error).stack?.slice(0, 600)); }
		await breath();
		if (errors.length > seen) check(`${name}: a GPU reclamou`, false, errors[seen]!.slice(0, 400));
	}
	return { out, errors: [...new Set(errors)].slice(0, 4) };
}
Object.assign(window, { run });
