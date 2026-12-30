// Atalhos para montar a interface.
type Props = Record<string, unknown>;
type Child = Node | string | null | false;

/** el('button', { class: 'x', onclick: f }, 'texto', outro) */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
	const e = document.createElement(tag);
	for (const [k, v] of Object.entries(props)) {
		if (v === undefined || v === null || v === false) continue;
		if (k === 'class') e.className = String(v);
		else if (k in e && typeof v !== 'string') (e as unknown as Props)[k] = v;
		else e.setAttribute(k, v === true ? '' : String(v));
	}
	e.append(...children.filter((c): c is Node | string => c !== null && c !== false));
	return e;
}

export const page = (name: string, query = ''): string => `${import.meta.env.BASE_URL}${name}.html${query}`;
export const file = (path: string): string => `${import.meta.env.BASE_URL}${path}`;

/** Botões de escolha, um só aceso. */
export function choices<T extends string>(options: readonly (readonly [T, string])[], now: () => T, pick: (v: T) => void, label: string): HTMLElement {
	const buttons = options.map(([v, text]) => el('button', { type: 'button', class: 'choice', onclick: () => { pick(v); paint(); } }, text));
	const paint = () => buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(options[i]![0] === now())));
	paint();
	return el('div', { class: 'choices', role: 'group', 'aria-label': label }, ...buttons);
}
