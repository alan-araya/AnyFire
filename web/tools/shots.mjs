// Fotografa as cenas de exemplo sem abrir janela: anda `--t` segundos em passos fixos e grava.
//
//   npm run shots                             todas, em web/.tmp/shots
//   npm run shots -- campfire gallery --t=6
//   npm run shots -- "gallery&item=Foguete"   com argumentos do endereço da cena
//   ... --gpu=integrada --tamanho=1600x900 --hud=1 --lang=pt
import fs from 'node:fs';
import path from 'node:path';
import { open } from './chrome.mjs';
import { TMP } from './paths.mjs';

const args = process.argv.slice(2);
const flag = (n, or) => args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? or;
const catalog = [...fs.readFileSync(new URL('../examples/src/catalog.ts', import.meta.url), 'utf8').matchAll(/id: '(\w+)'/g)].map((m) => m[1]);
const names = args.filter((a) => !a.startsWith('--'));
const size = flag('tamanho', '1280x720').split('x').map(Number);
const out = flag('saida', path.join(TMP, 'shots'));
const page = await open({ root: 'examples', url: null, size, gpu: flag('gpu', 'dedicada'), webgpu: !args.includes('--webgl') });
let failed = 0;
for (const n of names.length ? names : catalog) {
	const [id, ...rest] = n.split('&');
	page.logs.length = 0;
	const began = Date.now();
	try {
		await page.go(`/scene.html?scene=${id}&hud=${flag('hud', '0')}&lang=${flag('lang', 'en')}&${[...rest, flag('extra', '')].filter(Boolean).join('&')}`);
		await page.until(() => window.running, 40);
		await page.run((s) => window.demo.advance(s), Number(flag('t', '4')));
		await new Promise((ok) => setTimeout(ok, 150));
		const file = path.join(out, `${n.replace(/[&=]/g, '_')}.png`);
		await page.shot(file);
		const r = await page.run(() => ({ ...window.demo.server.report(), quality: window.demo.server.quality }));
		const bad = page.logs.filter((l) => /^\[(error|exceção|rede)/.test(l));
		if (bad.length) failed++;
		console.log(`${n}: ${((Date.now() - began) / 1000).toFixed(1)} s, ${r.fires} fogos (${r.volumes} em 3D, ${r.cards} cartões), ${(r.cells / 1e6).toFixed(1)} M células, ${r.lights} luzes, ${r.quality}${bad.length ? '\n   ' + bad.slice(0, 4).join('\n   ').slice(0, 1500) : ''}`);
	} catch (e) {
		failed++;
		console.log(`${n}: FALHOU ${e.message.slice(0, 1200)}`);
	}
}
await page.close();
process.exit(failed ? 1 : 0);
