// Quanto custa cada cena, rodando de verdade: fps, quadros longos, CPU e GPU do fogo.
//
//   npm run perf                              todas, na placa dedicada
//   npm run perf -- hundred "objects&auto=1"  só essas, com argumentos do endereço
//   ... --gpu=integrada --tamanho=1920x1080 --t=6 --espera=3
import fs from 'node:fs';
import { open } from './chrome.mjs';

const args = process.argv.slice(2);
const flag = (n, or) => args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? or;
const catalog = [...fs.readFileSync(new URL('../examples/src/catalog.ts', import.meta.url), 'utf8').matchAll(/id: '(\w+)'/g)].map((m) => m[1]);
const names = args.filter((a) => !a.startsWith('--'));
const page = await open({ root: 'examples', url: null, size: flag('tamanho', '1280x720').split('x').map(Number), gpu: flag('gpu', 'dedicada'), webgpu: !args.includes('--webgl') });
const rows = [];
for (const n of names.length ? names : catalog.map((c) => `${c}&auto=1`)) {
	const [id, ...rest] = n.split('&');
	try {
		await page.go(`/scene.html?scene=${id}&hud=0&${rest.join('&')}`);
		await page.until(() => window.running, 40);
		const r = await page.run(async (wait, seconds) => {
			const { demo } = window;
			const pause = (s) => new Promise((ok) => setTimeout(ok, s * 1000));
			await pause(wait);
			demo.perf = [];
			await pause(seconds);
			const p = demo.perf;
			demo.perf = null;
			const mean = (k) => p.reduce((s, x) => s + x[k], 0) / p.length;
			const sorted = p.map((x) => x.frame).sort((a, b) => a - b);
			const { volumes, cells, cards, fires } = demo.server.report();
			return { fps: 1000 / mean('frame'), p99: sorted[Math.floor(p.length * 0.99)], worst: sorted.at(-1), js: mean('js'), fire: mean('fire'), gpu: mean('gpu'), fires, volumes, cards, cells, quality: demo.server.quality };
		}, Number(flag('espera', '3')), Number(flag('t', '5')));
		const f = (x, d = 1) => +x.toFixed(d);
		rows.push({ cena: n, fps: Math.round(r.fps), '1% pior (ms)': f(r.p99), 'pior (ms)': f(r.worst), 'JS (ms)': f(r.js, 2), 'JS do fogo': f(r.fire, 2), 'GPU do fogo': f(r.gpu, 2), fogos: r.fires, '3D': r.volumes, 'M células': f(r.cells / 1e6, 2), qualidade: r.quality });
	} catch (e) {
		rows.push({ cena: n, erro: e.message.slice(0, 80) });
	}
}
await page.close();
console.table(rows);
