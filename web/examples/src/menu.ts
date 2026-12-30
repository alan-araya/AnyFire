// O menu: as nove cenas, o editor, a comparação e o projeto original. O mesmo desenho do menu do Godot
// (scenes/menu.tscn). A página é iluminada pela tocha simulada: torch.ts diz onde está a luz e quanto brilha.
import { SCENES } from './catalog.js';
import { choices, el, file, page } from './dom.js';
import { choose, type Locale, locale, LOCALES, tr } from './i18n.js';

const REPOSITORY = 'https://github.com/alan-araya/AnyFire';
const DRACARYS = 'https://github.com/alan-araya/ai.fable5_2.fire-simulation';
const QUALITIES = ['auto', 'low', 'medium', 'high', 'ultra'] as const;
type Choice = (typeof QUALITIES)[number];

let quality = (sessionStorage.getItem('anyfire-quality') ?? 'auto') as Choice;
let torch: import('./torch.js').Torch | null = null;

const card = (href: string, picture: string, title: string, text: string, away = false) => el('a', { class: 'card', href, ...(away ? { target: '_blank', rel: 'noopener' } : {}) },
	el('img', { src: file(picture), alt: '', width: 640, height: 290 }), el('h2', {}, tr(title)), el('p', {}, tr(text)));

function side(): HTMLElement {
	const languages = choices<Locale>(LOCALES, () => locale, (l) => { choose(l); draw(); }, tr('Language'));
	const qualities = choices<Choice>(QUALITIES.map((q) => [q, tr(q)] as const), () => quality, (q) => {
		quality = q;
		if (q === 'auto') sessionStorage.removeItem('anyfire-quality');
		else sessionStorage.setItem('anyfire-quality', q);
		torch?.setQuality(q);
	}, tr('Fire quality'));
	qualities.classList.add('two');
	return el('aside', { class: 'panel side' }, el('h2', {}, tr('Language')), languages, el('h2', {}, tr('Fire quality')), qualities, gpuNote);
}

const gpuNote = el('p', { class: 'note' });
/** Que placa o navegador deu à página, e o que fazer se não é a melhor. */
async function tellGpu(): Promise<void> {
	const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null);
	if (!adapter) gpuNote.textContent = tr('No WebGPU in this browser: the scenes open with drawn flames instead of simulated ones.');
	else if (adapter.info.vendor === 'intel' && /Windows/.test(navigator.userAgent)) {
		gpuNote.textContent = tr('The browser is using the integrated GPU. If this computer has a faster one, choose it in Windows Settings, System, Display, Graphics.');
	} else gpuNote.textContent = '';
}

function draw(): void {
	document.title = `AnyFire · ${tr('Real-time simulated fire for three.js')}`;
	const cards = el('nav', { class: 'cards', 'aria-label': tr('Scenes') },
		...SCENES.map((s) => card(page('scene', `?scene=${s.id}`), `menu/${s.id}.webp`, s.title, s.text)),
		card(page('editor'), 'menu/editor.webp', 'Profile editor', 'Shape a fire while it burns and take it to your game'),
		card(page('compare'), 'menu/compare.webp', 'Godot and three.js', 'The same fire in both engines, step for step'),
		card(DRACARYS, 'menu/dracarys.webp', 'Dracarys', 'The dragon where it all began, in its own project', true));
	const keys = el('p', { class: 'keys' }, el('kbd', {}, '← ↑ ↓ →'), tr('choose'), el('kbd', {}, 'Enter'), tr('open'));
	const main = el('main', {}, el('header', {}, el('h1', {}, 'AnyFire'), el('p', {}, tr('Real-time simulated fire for three.js'))), cards,
		el('footer', {}, keys, el('span', { class: 'links' }, el('a', { href: REPOSITORY }, tr('Use it in your project')),
			// o arquivo nasce com o site: em desenvolvimento ele não existe
			import.meta.env.PROD && el('a', { href: file('licenses.txt') }, tr('Licenses')))));
	document.querySelectorAll('main, aside').forEach((e) => { e.remove(); });
	document.body.append(main, side());
	void tellGpu();
}

// setas andam pela grade, como no Godot
addEventListener('keydown', (e) => {
	const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
	if (!step || e.altKey || e.ctrlKey || e.metaKey) return;
	const all = [...document.querySelectorAll<HTMLElement>('.card')];
	const now = document.activeElement as HTMLElement;
	e.preventDefault();
	if (!all.includes(now)) { all[0]!.focus(); return; }
	const at = (c: HTMLElement) => { const r = c.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] as const; };
	const [x, y] = at(now);
	let best: HTMLElement | null = null;
	let far = Infinity;
	for (const c of all) {
		const [cx, cy] = at(c);
		const ahead = (cx - x) * step[0]! + (cy - y) * step[1]!;
		const aside = Math.abs((cx - x) * step[1]!) + Math.abs((cy - y) * step[0]!);
		if (ahead < 8 || ahead + aside * 3 >= far) continue;
		far = ahead + aside * 3;
		best = c;
	}
	best?.focus();
});

const glow = el('div', { class: 'glow' });
const shade = el('div', { class: 'shade' });
const canvas = el('canvas', { class: 'torch', 'aria-hidden': 'true' });
document.body.append(glow, canvas, shade);
draw();
// a tocha só onde há lugar para ela, e depois de a página estar pronta para usar
if (matchMedia('(min-width: 1100px)').matches) {
	const { Torch } = await import('./torch.js');
	torch = await Torch.light(canvas, quality, (x, y, strength) => {
		const s = document.documentElement.style;
		s.setProperty('--lx', `${x.toFixed(0)}px`);
		s.setProperty('--ly', `${y.toFixed(0)}px`);
		s.setProperty('--glow', strength.toFixed(3));
	}).catch((e: unknown) => { console.warn(e); return null; });
	if (torch) canvas.classList.add('lit');
}
Object.assign(window, { ready: true });
