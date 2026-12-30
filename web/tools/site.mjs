// O site gerado (dist/) funciona como vai ser publicado? Serve a pasta num subcaminho, como o GitHub
// Pages, abre cada página e cada cena e acusa erro, arquivo que falta ou cena que não anda.
//
//   npm run site                 gera e confere
//   npm run site -- --webgl      sem WebGPU
import fs from 'node:fs';
import path from 'node:path';
import { open } from './chrome.mjs';
import { TMP } from './paths.mjs';

const only = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const catalog = [...fs.readFileSync(new URL('../examples/src/catalog.ts', import.meta.url), 'utf8').matchAll(/id: '(\w+)'/g)].map((m) => m[1]);
const page = await open({ site: 'dist', url: null, size: [1366, 768], webgpu: !process.argv.includes('--webgl') });
let failed = 0;
for (const u of ['index.html', 'compare.html', 'editor.html', ...catalog.map((c) => `scene.html?scene=${c}&auto=1`)].filter((u) => !only.length || only.some((o) => u.includes(o)))) {
	page.logs.length = 0;
	const name = u.replace(/\.html\??|scene=|&auto=1/g, ' ').trim().replace(/ +/g, '_');
	try {
		await page.go('/AnyFire/' + u);
		await page.until(() => window.ready || window.running, 40);
		await new Promise((ok) => setTimeout(ok, 2500));
		const s = await page.run(() => (window.demo ? { clock: window.demo.clock, fires: window.demo.server.report().fires } : null));
		await page.shot(path.join(TMP, 'site', name + '.png'));
		const bad = page.logs.filter((l) => /^\[(error|exceção|rede)/.test(l));
		const ok = !bad.length && (!s || s.clock > 1);
		if (!ok) failed++;
		console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${s ? `: ${s.clock.toFixed(1)} s, ${s.fires} fogos` : ''}${bad.length ? '\n   ' + bad.slice(0, 3).join('\n   ').slice(0, 900) : ''}`);
	} catch (e) {
		failed++;
		console.log(`FALHOU ${name}: ${e.message.slice(0, 600)}`);
	}
}
// as bibliotecas que vão dentro do JavaScript levam a licença junto
const licenses = await page.run(() => fetch('licenses.txt').then((r) => (r.ok ? r.text() : '')));
for (const name of ['three', '@dimforge/rapier3d-compat']) if (!licenses.includes(`## ${name} - `)) { failed++; console.log(`FALHOU licenses.txt: falta ${name}`); }
await page.close();
console.log(failed ? `${failed} página(s) com problema` : 'O site inteiro abre sem erro.');
process.exit(failed ? 1 : 0);
