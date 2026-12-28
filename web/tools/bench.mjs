// Quanto custa um fogo no navegador: com a placa ocupada o tempo todo (os números se repetem; medir
// entre um quadro e outro, com ela cochilando, não) e em tempo real.
//
//   npm run bench                                       fogueira e tocha, na placa dedicada
//   npm run bench -- --gpu=integrada --tamanho=1280x720
//   npm run bench -- campfire torch rocket --qualidade=medium
import { open } from './chrome.mjs';

const args = process.argv.slice(2);
const flag = (n, or) => args.find((a) => a.startsWith(`--${n}=`))?.split('=')[1] ?? or;
const names = args.filter((a) => !a.startsWith('--'));
const size = flag('tamanho', '1280x720').split('x').map(Number);
const page = await open({ root: 'tests', url: '/live.html', size, gpu: flag('gpu', 'dedicada') });
const rows = [];
let failed = false;
try {
	for (const name of names.length ? names : ['campfire', 'torch']) {
		const fire = { profile: name, mode: 'volume', at: [0, name === 'campfire' ? 0.05 : 0.6, 0], floorEnabled: name === 'campfire' };
		await page.run((s) => window.start(s), { fires: [fire], shadows: true, server: { quality: flag('qualidade', 'auto') } });
		await new Promise((ok) => setTimeout(ok, 1500));
		await page.run(() => window.reset());
		await new Promise((ok) => setTimeout(ok, 2500));
		const r = await page.run(() => window.result());
		const c = await page.run(() => window.cost(40));
		rows.push({ fogo: name, qualidade: r.quality, 'milhões de células': +(r.cells / 1e6).toFixed(2), 'passo (ms)': c.step, 'desenho da cena (ms)': c.draw, fps: r.fps, 'quadros lentos': r.slow });
		if (r.errors.length) { failed = true; console.error(name, r.errors); }
	}
} catch (e) {
	failed = true;
	console.error(e.message.slice(0, 2000), page.logs.slice(0, 8).join('\n'));
} finally {
	await page.close();
}
console.log(`Placa ${flag('gpu', 'dedicada')}, ${size.join('×')}, com sombra:`);
console.table(rows);
process.exit(failed ? 1 : 0);
