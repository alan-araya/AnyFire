// Interface das cenas: título e situação à esquerda, custo do fogo à direita e os atalhos embaixo.
import { el } from './dom.js';
import { tr } from './i18n.js';

/** [tecla, o que faz, ação quando tocam nela (para quem não tem teclado)] */
export type Hint = [string, string, (() => void)?];

export class Hud {
	readonly root = el('div', { class: 'hud' });
	private readonly status = el('p', { class: 'status' });
	private readonly fps = el('strong');
	private readonly stats = el('div');
	private seen = '';

	constructor(title: string, text: string, hints: Hint[]) {
		const body = el('p', { class: 'body' }, tr(text));
		// a explicação fica o tempo de ler e sai da frente do fogo
		setTimeout(() => body.classList.add('gone'), 11000);
		const keys = el('nav', { class: 'panel keys' });
		for (const [key, what, act] of hints) {
			keys.append(el(act ? 'button' : 'span', { class: 'hint', onclick: act }, el('kbd', {}, tr(key)), tr(what)));
		}
		this.root.append(el('section', { class: 'panel about' }, el('h1', {}, tr(title)), body, this.status), el('section', { class: 'panel numbers' }, this.fps, this.stats), keys);
		document.body.append(this.root);
	}

	setStatus(text: string): void {
		if (text === this.seen) return;
		this.seen = text;
		this.status.textContent = text;
	}

	setStats(fps: number, lines: string[]): void {
		this.fps.textContent = `${fps} fps`;
		this.stats.textContent = lines.join('\n');
	}

	toggle(): void {
		this.root.hidden = !this.root.hidden;
	}
}

/** Aviso no meio da tela: carregando, sem WebGPU, erro. */
export function notice(text: string, detail = ''): HTMLElement {
	document.querySelector('.notice')?.remove();
	const box = el('div', { class: 'notice' }, el('p', {}, text), detail && el('small', {}, detail));
	document.body.append(box);
	return box;
}
