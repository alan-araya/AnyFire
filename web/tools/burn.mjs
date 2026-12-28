// Os objetos queimam no navegador no mesmo ritmo que no Godot? Acende dez nos dois, no mesmo ponto, e
// compara a queima inteira: quanto foi consumido, quando chegou à metade e o maior incêndio.
//
//   npm run burn                  um minuto de fogo (uns 40 s de espera)
//   npm run burn -- --webgl       sem WebGPU, contra o Compatibility do Godot
//   npm run burn -- --sem-godot   usa a última gravação
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { open } from './chrome.mjs';
import { ENGINE, GODOT, TMP } from './paths.mjs';

const SECONDS = 60;
const LIMIT = 0.04;            // diferença máxima do consumido no fim, em fração do objeto
// Sem WebGPU são uns 30 pontos por objeto, sorteados pela superfície: o último bit do modelo já escolhe
// outros. Cada objeto pode variar mais; a média dos dez, não.
const LOOSE = 0.35;
const webgl = process.argv.includes('--webgl');
const file = path.join(TMP, webgl ? 'queima_webgl.json' : 'queima.json').replaceAll('\\', '/');
const source = fs.readFileSync(path.join(GODOT, 'tools/cross/queima.gd'), 'utf8');
const objects = Object.fromEntries([...source.matchAll(/"(\w+)": \[Vector3\(([^)]+)\), ([\d.]+)\]/g)].map((m) => [m[1], [m[2].split(',').map(Number), Number(m[3])]]));
fs.mkdirSync(TMP, { recursive: true });

if (!process.argv.includes('--sem-godot')) {
	await new Promise((ok) => spawn(ENGINE, ['--path', GODOT, ...(webgl ? ['--rendering-method', 'gl_compatibility'] : []), '--audio-driver', 'Dummy', '--position', '6000,3000', '--fixed-fps', '60', '--disable-vsync', '--resolution', '320x180',
		'--script', 'tools/cross/queima.gd', '--', file, String(SECONDS)], { stdio: 'ignore' }).on('exit', ok));
}
const gold = JSON.parse(fs.readFileSync(file, 'utf8'));
const page = await open({ root: 'tests', url: '/burn.html', size: [320, 180], webgpu: !webgl });
let here;
try {
	await page.run((o) => window.start(o), objects);
	for (let i = 0; i < SECONDS; i += 10) here = await page.run(() => window.run(600));
} catch (e) {
	console.error(e.message.slice(0, 2000), page.logs.slice(0, 8).join('\n'));
}
await page.close();
if (!here) process.exit(1);
const half = (l) => l.findIndex(([, c]) => c >= 0.5) + 1 || '—';
const top = (l) => Math.max(...l.map(([b]) => b));
let failed = 0;
console.table(Object.keys(gold).map((o) => {
	const [g, h] = [gold[o], here[o]];
	const ok = Math.abs(g.at(-1)[1] - h.at(-1)[1]) <= (webgl ? LOOSE : LIMIT);
	if (!ok) failed++;
	return { objeto: o, 'consumido Godot': g.at(-1)[1], aqui: h.at(-1)[1], 'metade (s) Godot': half(g), 'aqui (s)': half(h), 'maior fogo Godot': top(g), 'aqui ': top(h), ok: ok ? 'sim' : 'NÃO' };
}));
const mean = (all) => Object.values(all).reduce((s, l) => s + l.at(-1)[1], 0) / Object.keys(all).length;
if (Math.abs(mean(gold) - mean(here)) > LIMIT) failed++;
console.log(`Consumido, em média: ${mean(gold).toFixed(3)} no Godot, ${mean(here).toFixed(3)} aqui.`);
console.log(failed ? `${failed} objeto(s) fora do limite` : 'Todos queimam no ritmo do Godot.');
process.exit(failed ? 1 : 0);
