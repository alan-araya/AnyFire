// Textos da interface. São escritos em inglês e o próprio texto é a chave: a tradução vem dos mesmos
// .po do projeto Godot (godot/translations), mais os que só existem aqui (web.pt.json e web.es.json).
import esPo from '../../../godot/translations/es.po?raw';
import ptPo from '../../../godot/translations/pt_BR.po?raw';
import esWeb from './web.es.json';
import ptWeb from './web.pt.json';

export const LOCALES = [['en', 'English'], ['pt', 'Português'], ['es', 'Español']] as const;
export type Locale = (typeof LOCALES)[number][0];

function po(text: string): Record<string, string> {
	const out: Record<string, string> = {};
	const unquote = (s: string) => [...s.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => JSON.parse(`"${m[1]}"`) as string).join('');
	for (const m of text.matchAll(/msgid ((?:"(?:[^"\\]|\\.)*"\s*)+)msgstr ((?:"(?:[^"\\]|\\.)*"\s*)+)/g)) {
		const key = unquote(m[1]!);
		if (key) out[key] = unquote(m[2]!);
	}
	return out;
}

const tables: Record<Locale, Record<string, string>> = { en: {}, pt: { ...po(ptPo), ...ptWeb }, es: { ...po(esPo), ...esWeb } };
const query = new URLSearchParams(location.search);
const known = (s: string | null): Locale | null => LOCALES.find(([l]) => s?.toLowerCase().startsWith(l))?.[0] ?? null;

/** O padrão é inglês, seja qual for o idioma do navegador. O que vier no endereço (?lang=pt) ou for escolhido no menu fica guardado. */
const asked = known(query.get('lang'));
export let locale: Locale = asked ?? known(localStorage.getItem('anyfire-lang')) ?? 'en';

export function choose(l: Locale): void {
	locale = l;
	localStorage.setItem('anyfire-lang', l);
	document.documentElement.lang = l;
}
if (asked) choose(asked);
document.documentElement.lang = locale;

/** Os textos pedidos que não têm tradução: o tools/i18n.mjs lê daqui. */
export const missing = new Set<string>();
Object.assign(window, { missing, tr });

/** Traduz; %s e %d recebem os valores, na ordem. */
export function tr(text: string, ...values: (string | number)[]): string {
	const s = tables[locale][text] ?? text;
	// (nome de tecla é igual em todas)
	if (locale !== 'en' && !/^(?:[\W\d_]|[A-Z]|WASD|Tab|Esc)*$/.test(text) && tables[locale][text] === undefined) missing.add(text);
	return s.replace(/%[sd]|%%/g, (m) => (m === '%%' ? '%' : String(values.shift() ?? '')));
}

/** Número com uma casa decimal: vírgula em português e espanhol. */
export const num = (x: number, digits = 1): string => (locale === 'en' ? x.toFixed(digits) : x.toFixed(digits).replace('.', ','));
