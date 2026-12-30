// Editor de perfis: a chama ao vivo e, ao lado, todos os campos do perfil. O que sai daqui abre nas duas
// engines: código ou .json para o three.js, .tres para o Godot. O endereço guarda o que foi mudado.
import { Color, GridHelper, Mesh, MeshStandardMaterial, NoToneMapping, PlaneGeometry, RenderPipeline, Scene, SRGBColorSpace, Vector3, WebGPURenderer } from 'three/webgpu';
import { pass, vec4 } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { agx, AnyFire, AnyFireProfile, AnyFireServer, type FieldInfo, PROFILE_FIELDS, type ProfileData, type ProfileName, profileNames, type Quality, SceneSolids } from 'anyfire';
import help from '../../../shared/profiles.json';
import { OrbitCamera } from './cameras.js';
import { choices, el, page } from './dom.js';
import { notice } from './hud.js';
import { num, tr } from './i18n.js';

type Key = keyof ProfileData;
type Fields = Partial<Record<Key, unknown>>;
const docs = help.properties as unknown as Record<string, { doc: string }>;
const camel = (s: string) => s.replace(/_+(\w)/g, (_, c: string) => c.toUpperCase());
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const ON_FLOOR = new Set(['campfire', 'ground_fire', 'explosion', 'barrel_fire', 'smoke_column']);

// ---- o que está sendo editado -----------------------------------------------------------------------

let base: ProfileName = 'torch';
let profile = new AnyFireProfile(base);
let mode: 'volume' | 'card' = 'volume';
let floor = false;
const original = () => new AnyFireProfile(base).data();
function changes(): Fields {
	const [now, then] = [profile.data(), original()];
	return Object.fromEntries((Object.keys(PROFILE_FIELDS) as Key[]).filter((k) => !same(now[k], then[k])).map((k) => [k, now[k]]));
}

/** #torch ou #torch={"buoyancy":6} */
function readAddress(): void {
	const [name = '', json] = decodeURIComponent(location.hash.slice(1)).split(/=(.*)/s);
	if (!(profileNames as string[]).includes(name)) return;
	base = name as ProfileName;
	try { profile = new AnyFireProfile(base, json ? JSON.parse(json) as Partial<ProfileData> : {}); } catch { profile = new AnyFireProfile(base); }
}
let writing = 0;
function writeAddress(): void {
	clearTimeout(writing);
	writing = window.setTimeout(() => {
		const c = changes();
		history.replaceState(null, '', '#' + encodeURIComponent(base + (Object.keys(c).length ? '=' + JSON.stringify(c) : '')));
	}, 250);
}

const code = () => {
	const c = Object.entries(changes());
	const made = c.length ? `new AnyFireProfile('${base}', {\n${c.map(([k, v]) => `\t${k}: ${JSON.stringify(v).replace(/"/g, "'").replace(/,/g, ', ')},`).join('\n')}\n})` : `'${base}'`;
	return `const fire = new AnyFire({ profile: ${made} });\nscene.add(fire);\n`;
};

// ---- os campos ----------------------------------------------------------------------------------------

const painters: (() => void)[] = [];
const said = el('p', { class: 'help', 'aria-live': 'polite' });
const hint = () => tr('Point at a field to see what it does. Double-click its name to undo it.');
const count = el('span', { class: 'count' });

function change(k: Key, v: unknown): void {
	profile.set({ [k]: v } as Partial<ProfileData>);
	touched();
}
function touched(): void {
	for (const p of painters) p();
	const n = Object.keys(changes()).length;
	count.textContent = n ? tr('%d changed', n) : '';
	place();
	writeAddress();
}

const hex = (c: number[]) => '#' + c.slice(0, 3).map((x) => Math.round(Math.min(Math.max(x, 0), 1) * 255).toString(16).padStart(2, '0')).join('');
const unhex = (s: string): number[] => [1, 3, 5].map((i) => +(parseInt(s.slice(i, i + 2), 16) / 255).toFixed(4));
const tidy = (x: number) => +x.toFixed(4);

function widget(k: Key, info: FieldInfo, id: string): HTMLElement {
	const get = () => profile[k] as unknown;
	const number = (read: () => number, write: (x: number) => void, extra = {}) => {
		const [, , step = info.type === 'int' ? 1 : 0.01] = info.range ?? [];
		const e = el('input', { type: 'number', step: String(step), ...extra });
		e.addEventListener('change', () => { const x = Number(e.value); if (Number.isFinite(x)) write(info.type === 'int' ? Math.round(x) : x); });
		painters.push(() => { if (document.activeElement !== e) e.value = String(tidy(read())); });
		return e;
	};
	switch (info.type) {
		case 'bool': {
			const e = el('input', { type: 'checkbox', id });
			e.addEventListener('change', () => change(k, e.checked));
			painters.push(() => { e.checked = get() as boolean; });
			return e;
		}
		case 'enum': {
			const e = el('select', { id }, ...info.options!.map((o) => el('option', { value: o }, o)));
			e.addEventListener('change', () => change(k, e.value));
			painters.push(() => { e.value = get() as string; });
			return e;
		}
		case 'color': {
			const e = el('input', { type: 'color', id });
			e.addEventListener('input', () => change(k, unhex(e.value)));
			painters.push(() => { e.value = hex(get() as number[]); });
			return e;
		}
		case 'vec2': case 'vec3': return el('span', { class: 'vector' }, ...(get() as number[]).map((_, i) => number(() => (get() as number[])[i]!, (x) => change(k, (get() as number[]).map((o, j) => (j === i ? x : o))),
			i === 0 ? { id } : { 'aria-label': `${k} ${'xyz'[i]}` })));
		case 'gradient': {
			const list = el('span', { class: 'gradient' });
			type G = { offsets: number[]; colors: number[][] };
			const now = (): G => structuredClone((get() as G | null) ?? { offsets: [0, 0.5, 1], colors: [[0.35, 0.05, 0], [1, 0.45, 0.1], [1, 0.95, 0.8]] });
			let drawn = '';
			painters.push(() => {
				if (JSON.stringify(get()) === drawn) return;
				drawn = JSON.stringify(get());
				const g = now();
				list.replaceChildren(...(get() ? g.offsets.map((o, i) => {
					const at = el('input', { type: 'range', min: '0', max: '1', step: '0.01', value: String(o), 'aria-label': tr('Position of colour %d', i + 1) });
					const c = el('input', { type: 'color', value: hex(g.colors[i]!), 'aria-label': tr('Colour %d', i + 1) });
					const put = () => {
						const n = now();
						n.offsets[i] = Number(at.value);
						n.colors[i] = unhex(c.value);
						const order = n.offsets.map((_, j) => j).sort((a, b) => n.offsets[a]! - n.offsets[b]!);
						change(k, { offsets: order.map((j) => n.offsets[j]!), colors: order.map((j) => n.colors[j]!) });
					};
					at.addEventListener('change', put);
					c.addEventListener('change', put);
					return el('span', {}, c, at);
				}) : []), el('button', { type: 'button', id, onclick: () => {
					const g2 = now();
					if (get()) { g2.offsets.push(1); g2.colors.push([1, 1, 1]); }
					change(k, g2);
				} }, tr('Add a colour')));
			});
			return list;
		}
		default: {
			const box = number(() => get() as number, (x) => change(k, x), info.range ? { 'aria-label': k } : { id });
			if (!info.range) return box;
			const [min, max, step] = info.range;
			const e = el('input', { type: 'range', id, min: String(min), max: String(max), step: String(step) });
			e.addEventListener('input', () => change(k, Number(e.value)));
			painters.push(() => { e.value = String(get()); });
			return el('span', { class: 'amount' }, e, box);
		}
	}
}

function fields(): HTMLElement[] {
	const groups = new Map<string, HTMLElement[]>();
	for (const [k, info] of Object.entries(PROFILE_FIELDS) as [Key, FieldInfo][]) {
		const id = `f-${k}`;
		const name = el('label', { for: id }, k);
		name.addEventListener('dblclick', () => change(k, original()[k]));
		const row = el('div', { class: 'field' }, name, widget(k, info, id));
		const tell = () => { said.textContent = `${k}: ${(docs[info.godot]?.doc ?? '').replace(/\b[a-z]+(?:_[a-z]+)+\b/g, (w) => (docs[w] ? camel(w) : w))}`; };
		row.addEventListener('pointerenter', tell);
		row.addEventListener('focusin', tell);
		painters.push(() => row.classList.toggle('changed', !same(profile[k], original()[k])));
		if (!groups.has(info.group)) groups.set(info.group, []);
		groups.get(info.group)!.push(row);
	}
	return [...groups].map(([g, rows], i) => el('details', { open: i === 1 }, el('summary', {}, tr(g)), ...rows));
}

// ---- a cena --------------------------------------------------------------------------------------------

const scene = new Scene();
let camera: OrbitCamera;
let server: AnyFireServer;
let fire: AnyFire | null = null;
const ground = new Mesh(new PlaneGeometry(200, 200).rotateX(-Math.PI / 2), new MeshStandardMaterial({ color: new Color().setRGB(0.42, 0.37, 0.32, SRGBColorSpace), roughness: 1 }));
ground.receiveShadow = true;
/** Meio metro por quadrado: dá a medida do fogo. */
const grid = new GridHelper(20, 40, 0x57483c, 0x332c27);

function place(): void {
	if (!fire) return;
	const tall = profile.volumeSize[1];
	ground.position.y = floor ? 0 : -profile.volumeAnchor[1] * tall - (profile.turnsWithNode ? 0.4 : 0);
	grid.position.y = ground.position.y + 0.002;
	(server.physics as SceneSolids).ground = ground.position.y;      // o jato para nele
	fire.floorEnabled = floor;
}
/** O fogo inteiro na tela, livre do painel. */
function look(): void {
	const [wide, tall, deep] = profile.volumeSize;
	const [, ay, az] = profile.volumeAnchor;
	const middle = profile.turnsWithNode ? new Vector3(0, 0, (0.5 - az) * deep) : new Vector3(0, (0.45 - ay) * tall, 0);
	const far = Math.max(tall, wide, deep) * 1.75;
	camera.minDistance = far * 0.15;
	camera.maxDistance = far * 4;
	camera.place(middle.clone().add(new Vector3(0.62, 0.16, 0.77).normalize().multiplyScalar(far)), middle);
}
function light(): void {
	fire?.dispose();
	fire = new AnyFire({ profile, mode, floorEnabled: floor });
	// o que acaba sozinho, como uma explosão, recomeça
	const mine = fire;
	fire.addEventListener('finished', () => setTimeout(() => { if (fire === mine) mine.play(); }, 500));
	scene.add(fire);
	place();
}
function start(name: ProfileName, from?: AnyFireProfile): void {
	base = name;
	profile = from ?? new AnyFireProfile(name);
	floor = ON_FLOOR.has(name);
	light();
	look();
	touched();
	said.textContent = hint();
}

// ---- a página ------------------------------------------------------------------------------------------

function save(name: string, text: string): void {
	const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
	el('a', { href: url, download: name }).click();
	setTimeout(() => { URL.revokeObjectURL(url); }, 2000);
}
function copy(button: HTMLButtonElement, text: string): void {
	const was = button.textContent;
	navigator.clipboard.writeText(text).then(() => { button.textContent = tr('Copied'); }, () => { button.textContent = tr('The browser did not allow it'); })
		.finally(() => setTimeout(() => { button.textContent = was; }, 1600));
}

async function main(): Promise<void> {
	readAddress();
	floor = ON_FLOOR.has(base);
	const wait = notice(tr('Loading…'));
	const renderer = new WebGPURenderer({ antialias: false, powerPreference: 'high-performance' });
	renderer.shadowMap.enabled = true;
	document.body.prepend(renderer.domElement);
	camera = new OrbitCamera({ type: 'OrbitCamera', props: { fov: 40, near: 0.01, far: 500 }, position: [1, 1, 1] } as never, renderer.domElement);
	const panel = el('aside', { class: 'panel tools' });
	const fit = () => {
		// a imagem ocupa o que o painel deixa livre
		const wide = innerWidth > 900;
		const w = wide ? innerWidth - 420 : innerWidth;
		const h = wide ? innerHeight : Math.round(innerHeight * 0.44);
		renderer.setPixelRatio(Math.min(devicePixelRatio, Math.sqrt(2.6e6 / (w * h))));
		renderer.setSize(w, h);
		camera.fit(w / h);
	};
	fit();
	addEventListener('resize', fit);
	await renderer.init();
	scene.background = new Color().setRGB(0.02, 0.025, 0.035, SRGBColorSpace);
	scene.add(camera, ground, grid);
	const asked = sessionStorage.getItem('anyfire-quality') as Quality | null;
	server = new AnyFireServer(renderer, scene, camera, { quality: asked ?? 'auto', assets: `${import.meta.env.BASE_URL}anyfire/`, sound: false });
	await server.ready;

	const from = el('select', { id: 'from' }, ...profileNames.map((n) => el('option', { value: n }, n)));
	from.value = base;
	from.addEventListener('change', () => { start(from.value as ProfileName); });
	const wind = el('input', { type: 'range', id: 'wind', min: '-6', max: '6', step: '0.1', value: '0' });
	wind.addEventListener('input', () => { server.wind.x = Number(wind.value); });
	const onFloor = el('input', { type: 'checkbox', id: 'floor' });
	onFloor.addEventListener('change', () => { floor = onFloor.checked; place(); });
	painters.push(() => { onFloor.checked = floor; from.value = base; });
	const picker = el('input', { type: 'file', accept: '.json,.tres,.txt', hidden: true });
	picker.addEventListener('change', () => {
		void picker.files?.[0]?.text().then((t) => {
			start('torch', AnyFireProfile.parse(t));
		}).catch((e: unknown) => { said.textContent = e instanceof Error ? e.message : String(e); }).finally(() => { picker.value = ''; });
	});
	const button = (text: string, act: (b: HTMLButtonElement) => void) => { const b = el('button', { type: 'button', onclick: () => { act(b); } }, tr(text)); return b; };
	panel.append(
		el('header', {}, el('a', { class: 'back', href: page('index') }, 'AnyFire'), el('h1', {}, tr('Profile editor'))),
		el('div', { class: 'view' },
			el('div', { class: 'field' }, el('label', { for: 'from' }, tr('Start from')), from),
			el('div', { class: 'field' }, el('span', {}, tr('Simulation')), choices<'volume' | 'card'>([['volume', '3D'], ['card', '2D']], () => mode, (m) => { mode = m; light(); }, tr('Simulation'))),
			el('div', { class: 'field' }, el('label', { for: 'wind' }, tr('Wind')), wind),
			el('div', { class: 'field' }, el('label', { for: 'floor' }, tr('Floor right below')), onFloor)),
		el('div', { class: 'groups' }, ...fields()), said,
		el('footer', {}, el('p', {}, count, el('button', { type: 'button', class: 'plain', onclick: () => { start(base); } }, tr('Start over'))),
			button('Copy the code', (b) => { copy(b, code()); }), button('Copy the link', (b) => { copy(b, location.href); }),
			button('Save for three.js (.json)', () => { save('my_fire.json', JSON.stringify(profile, null, '\t') + '\n'); }), button('Save for Godot (.tres)', () => { save('my_fire.tres', profile.toTres()); }),
			button('Open a .json or .tres', () => { picker.click(); }), picker));
	document.body.append(panel);
	start(base, profile);

	const picture = pass(scene, camera, { samples: 4 } as never);
	const seen = picture.getTextureNode();
	const post = new RenderPipeline(renderer);
	post.outputColorTransform = false;
	renderer.toneMapping = NoToneMapping;
	post.outputNode = vec4(agx(seen.add(bloom(seen, 0.34, 0.45, 1.15))), 1);
	const stats = el('p', { class: 'stats' });
	document.body.append(stats);
	wait.remove();
	let last = 0;
	let frames = 0;
	let clock = 0;
	void renderer.setAnimationLoop((now) => {
		const delta = last ? Math.min((now - last) / 1000, 0.25) : 1 / 60;
		last = now;
		camera.update(delta, now / 1000);
		server.update(delta);
		post.render();
		frames++;
		clock += delta;
		if (clock < 0.5) return;
		const { cells } = server.report();
		stats.textContent = `${Math.round(frames / clock)} fps` + (cells ? ` · ${tr('%s M cells', num(cells / 1e6, 2))}` : '');
		frames = clock = 0;
	});
	Object.assign(window, { ready: true, editor: { profile: () => profile, fire: () => fire, server, change, start, code } });
}

document.title = `AnyFire · ${tr('Profile editor')}`;
main().catch((e: unknown) => {
	console.error(e);
	notice(tr('This page could not start.'), e instanceof Error ? e.message : String(e));
});
