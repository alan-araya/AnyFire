// Todo texto do site tem tradução? Abre cada página e cada cena em português e em espanhol e lista o que
// a função tr() não achou; depois procura no código os textos que não chegaram a aparecer.
//
//   npm run i18n
//
// As traduções vêm dos .po do Godot; as que só existem aqui, de examples/src/web.pt.json e web.es.json.
import fs from 'node:fs';
import path from 'node:path';
import { open } from './chrome.mjs';
import { WEB } from './paths.mjs';

const SRC = path.join(WEB, 'examples/src');
const catalog = [...fs.readFileSync(path.join(SRC, 'catalog.ts'), 'utf8').matchAll(/id: '(\w+)'/g)].map((m) => m[1]);
const files = ['', 'scenes'].flatMap((d) => fs.readdirSync(path.join(SRC, d)).filter((f) => f.endsWith('.ts')).map((f) => path.join(SRC, d, f)));
const written = new Set(files.flatMap((f) => [...fs.readFileSync(f, 'utf8').matchAll(/\btr\(\s*'((?:[^'\\]|\\.)*)'/g)].map((m) => JSON.parse(`"${m[1].replace(/\\'/g, "'").replace(/"/g, '\\"')}"`))));
const page = await open({ root: 'examples', url: null, size: [1000, 700] });
let failed = 0;
for (const lang of ['pt', 'es']) {
	const found = new Set();
	for (const url of ['index.html?', 'editor.html?', 'compare.html?', ...catalog.map((c) => `scene.html?scene=${c}&`)]) {
		try {
			await page.go(`/${url}lang=${lang}`);
			await page.until(() => window.ready || window.running, 40);
			for (const t of await page.run(() => [...window.missing])) found.add(t);
		} catch (e) {
			failed++;
			console.log(url, e.message.slice(0, 300));
		}
	}
	const own = JSON.parse(fs.readFileSync(path.join(SRC, `web.${lang}.json`), 'utf8'));
	for (const t of await page.run((l) => { for (const x of l) window.tr(x); return [...window.missing]; }, [...written])) found.add(t);
	// o que está no JSON e ninguém usa mais
	const source = files.map((f) => fs.readFileSync(f, 'utf8')).join('\n') + fs.readFileSync(path.join(SRC, 'scenes.json'), 'utf8') + fs.readFileSync(path.join(WEB, 'anyfire/src/generated/profiles.ts'), 'utf8');
	const spare = Object.keys(own).filter((k) => !source.includes(k.replace(/'/g, "\\'")) && !source.includes(JSON.stringify(k).slice(1, -1)));
	if (found.size) { failed++; console.log(`${lang}: sem tradução\n   ${[...found].join('\n   ')}`); }
	if (spare.length) { failed++; console.log(`${lang}: sobrando em web.${lang}.json\n   ${spare.join('\n   ')}`); }
}
await page.close();
console.log(failed ? 'Há texto a resolver.' : 'Todo texto tem tradução em português e em espanhol.');
process.exit(failed ? 1 : 0);
