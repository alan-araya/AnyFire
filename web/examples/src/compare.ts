// A mesma chama nas duas engines, com um divisor. As imagens saem de `npm run pictures -- compare` (os
// mesmos passos, com os mesmos parâmetros) e os números, de `npm run parity -- --gravar`.
import { el, file, page } from './dom.js';
import { locale, tr } from './i18n.js';
import measured from './parity.json';

interface Numbers { steps: number; same: number; heat: number; soot: number; burn?: number; consumed?: number }
const cases = measured.cases as Record<string, Numbers>;
/** imagem, título e o caso medido */
const PAIRS = [
	['campfire', 'Campfire', 'campfire'], ['torch', 'Torch', 'torch'], ['blast_ground_48', 'Explosion', 'blast_ground'], ['flamethrower', 'Flamethrower', 'flamethrower'],
	['gas_burner', 'Gas burner', 'gas_burner'], ['arcane', 'Arcane flame', 'arcane'], ['burn_tree', 'Burning tree', 'burn_tree'], ['card_torch', '2D torch', 'card_torch'],
] as const;
/** O que cada caso medido é, na tabela. */
const NAMES: Record<string, string> = {
	arcane: 'Arcane flame', barrel_fire: 'Fire barrel', blast_air: 'Explosion in mid-air', blast_ground: 'Explosion on the ground', brazier: 'Brazier', burn_crate: 'Burning crate', burn_hay: 'Burning hay',
	burn_tree: 'Burning tree', campfire: 'Campfire', campfire_solids: 'Campfire with wind and solids', candle: 'Candle', card_brazier: '2D brazier', card_campfire: '2D campfire', card_candle: '2D candle',
	card_smoke: '2D smoke', card_swing: '2D torch, swinging', card_torch: '2D torch', explosion: 'Fireball of an explosion', fireball: 'Fireball', fireball_fly: 'Fireball, flying', flamethrower: 'Flamethrower',
	gas_burner: 'Gas burner', ground_fire: 'Fire on the ground', rocket: 'Rocket', smoke_column: 'Smoke column', torch: 'Torch', torch_swing: 'Torch, swinging in the wind',
};
const show = (x: number, digits: number, sign = false) => new Intl.NumberFormat(locale === 'pt' ? 'pt-BR' : locale, { minimumFractionDigits: digits, maximumFractionDigits: digits, signDisplay: sign ? 'exceptZero' : 'auto' }).format(x);

document.title = `AnyFire · ${tr('Godot and three.js')}`;
const godot = el('img', { alt: '', width: 960, height: 720 });
const three = el('img', { alt: '', width: 960, height: 720, class: 'over' });
const bar = el('input', { type: 'range', min: '0', max: '100', step: '0.1', value: '50', 'aria-label': tr('Divider between Godot and three.js') });
const line = el('p', { class: 'numbers' });
const frame = el('figure', { class: 'slider' }, godot, three, el('span', { class: 'tag left' }, 'Godot'), el('span', { class: 'tag right' }, 'three.js'), el('span', { class: 'handle' }), bar);
const split = () => frame.style.setProperty('--at', `${bar.value}%`);
bar.addEventListener('input', split);
split();

const picks = PAIRS.map(([picture, title, id]) => el('button', { type: 'button', class: 'pick', onclick: () => pick(picture, title, id) },
	el('span', {}, el('img', { src: file(`compare/${picture}_three.webp`), alt: '', width: 160, height: 120 })), tr(title)));
function pick(picture: string, title: string, id: string): void {
	picks.forEach((b, i) => b.setAttribute('aria-pressed', String(PAIRS[i]![0] === picture)));
	godot.src = file(`compare/${picture}_godot.webp`);
	three.src = file(`compare/${picture}_three.webp`);
	godot.alt = `${tr(title)}, Godot`;
	three.alt = `${tr(title)}, three.js`;
	const m = cases[id]!;
	const step = Number(picture.match(/_(\d+)$/)?.[1] ?? m.steps);
	line.replaceChildren(tr('Step %d of the simulation. Total heat: %s%% apart.', step, show(m.heat, 2, true)));
}

const rows = Object.entries(NAMES).filter(([id]) => cases[id]).map(([id, name]) => {
	const m = cases[id]!;
	return el('tr', {}, el('th', { scope: 'row' }, tr(name)), el('td', {}, String(m.steps)), el('td', {}, show(m.same, 5)), el('td', {}, `${show(m.heat, 2, true)}%`), el('td', {}, `${show(m.soot, 2, true)}%`));
});
document.body.append(el('main', {},
	el('header', {}, el('a', { class: 'back', href: page('index') }, 'AnyFire'), el('h1', {}, tr('The same fire in two engines')),
		el('p', {}, tr('Both sides took the same steps with the same parameters. Drag the divider.'))),
	el('div', { class: 'stage' }, el('div', {}, frame, line), el('div', { class: 'picks' }, ...picks)),
	el('section', { class: 'measured' }, el('h2', {}, tr('What was measured')),
		el('p', {}, tr('The three.js version runs the same compute shaders, converted to WebGPU. At step 30 the gas still has to match cell by cell: a correlation of 1 is a perfect match. At the end only the totals have to. Turbulence amplifies the last digit of every sum, and two identical jets end up with their eddies in different places.')),
		el('div', { class: 'scroll' }, el('table', {}, el('thead', {}, el('tr', {}, ...['Fire', 'Steps', 'Gas at step 30', 'Heat at the end', 'Soot at the end'].map((h) => el('th', { scope: 'col' }, tr(h))))), el('tbody', {}, ...rows))),
		el('p', { class: 'note' }, tr('Measured on an %s.', measured.gpu)))));
pick(...PAIRS[0]);
Object.assign(window, { ready: true });
