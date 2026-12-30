// O fogo acende o que está perto no mesmo tempo que no Godot? Roda o godot/tools/anyfire/contato.gd e a
// mesma medida no navegador: segundos até uma caixa pegar fogo, conforme a distância.
//
//   npm run contact                  tocha, 3D e 2D
//   npm run contact -- campfire 2.2  outro perfil, com as distâncias multiplicadas
//   npm run contact -- vizinhas      uma caixa em chamas e a do lado
//   ... --webgl                      sem WebGPU, contra o Compatibility do Godot
import { spawnSync } from 'node:child_process';
import { open } from './chrome.mjs';
import { ENGINE, GODOT } from './paths.mjs';

const webgl = process.argv.includes('--webgl');
const [what = 'torch', k = '1'] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const r = spawnSync(ENGINE, ['--path', GODOT, ...(webgl ? ['--rendering-method', 'gl_compatibility'] : []), '--audio-driver', 'Dummy', '--position', '6000,3000', '--fixed-fps', '60', '--disable-vsync', '--resolution', '320x180',
	'--script', 'tools/anyfire/contato.gd', '--', what, k], { encoding: 'utf8' });
const godot = {};
for (const l of r.stdout.split('\n')) {
	const m = l.trim().match(/^\S+\s+((?:lado|cima|viga)(?: [23]D)?)\s+(.*)$/);
	if (m) godot[m[1]] = m[2].trim().split(/\s+/).map((x) => x.split('→')).map(([gap, t]) => [gap, t]);
}
if (!Object.keys(godot).length) { console.error('O Godot não mediu nada:', r.error?.message ?? '', (r.stdout + r.stderr).slice(-1500)); process.exit(1); }
const page = await open({ root: 'tests', url: '/burn.html', size: [320, 180], webgpu: !webgl });
let failed = 0;
try {
	const cases = await page.run((what, k, s) => window.contact(what, k, s), what, Number(k), what === 'vizinhas' ? 45 : 14);
	const rows = [];
	for (const [row, list] of Object.entries(godot)) {
		const own = cases.filter((c) => c.row === row).map((c) => (c.time > 0 ? c.time.toFixed(1) + 's' : 'não'));
		const line = { caso: row };
		list.forEach(([gap, t], i) => {
			line[`${gap} m`] = `${t} | ${own[i]}`;
		});
		// O tempo do meio entre as três distâncias mais curtas. Na borda do alcance quem manda é o acaso: o
		// próprio Godot muda de 2 a 13 s de uma vez para outra.
		const middle = (l) => l.slice(0, 3).map((t) => parseFloat(t) || 99).sort((x, y) => x - y)[1];
		const [a, b] = [middle(list.map(([, t]) => t)), middle(own)];
		line['a do meio, das 3 mais perto'] = `${a.toFixed(1)}s | ${b.toFixed(1)}s`;
		if (Math.abs(a - b) > 0.45 * Math.max(a, b)) failed++;
		rows.push(line);
	}
	console.log(`${what}: Godot | navegador`);
	console.table(rows);
	const bad = page.logs.filter((l) => /^\[(error|exceção)/.test(l));
	if (bad.length) console.log(bad.slice(0, 3).join('\n').slice(0, 1500));
} catch (e) {
	failed++;
	console.error(e.message.slice(0, 2000), page.logs.slice(0, 8).join('\n').slice(0, 2000));
}
await page.close();
console.log(failed ? `${failed} caso(s) diferentes demais` : 'O alcance é o mesmo.');
process.exit(failed ? 1 : 0);
