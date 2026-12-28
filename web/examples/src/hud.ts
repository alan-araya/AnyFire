// Interface das cenas: título e situação à esquerda, custo do fogo à direita e os atalhos embaixo.
import { tr } from './i18n.js';

/** [tecla, o que faz, ação quando tocam nela (para quem não tem teclado)] */
export type Hint = [string, string, (() => void)?];

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
	const e = document.createElement(tag);
	if (cls) e.className = cls;
	if (text) e.textContent = text;
	return e;
};

export class Hud {
	readonly root = el('div', 'hud');
	private readonly status = el('p', 'status');
	private readonly fps = el('strong');
	private readonly stats = el('div');
	private seen = '';

	constructor(title: string, text: string, hints: Hint[]) {
		const left = el('section', 'panel about');
		const body = el('p', 'body', tr(text));
		left.append(el('h1', '', tr(title)), body, this.status);
		// a explicação fica o tempo de ler e sai da frente do fogo
		setTimeout(() => body.classList.add('gone'), 11000);
		const right = el('section', 'panel numbers');
		right.append(this.fps, this.stats);
		const keys = el('nav', 'panel keys');
		for (const [key, what, act] of hints) {
			const b = el(act ? 'button' : 'span', 'hint');
			b.append(el('kbd', '', tr(key)), tr(what));
			if (act) b.addEventListener('click', act);
			keys.append(b);
		}
		this.root.append(left, right, keys);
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
	const box = el('div', 'notice');
	box.append(el('p', '', text));
	if (detail) box.append(el('small', '', detail));
	document.body.append(box);
	return box;
}
