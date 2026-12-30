// A física do navegador é a do Godot? Grava os casos no Godot, repete os mesmos passos no WebGPU e
// compara o gás. Sai com erro se algum passar dos limites.
//
// São duas perguntas. No passo 30 as contas ainda têm de coincidir célula a célula. No fim, o que se
// compara é o total: um escoamento turbulento amplifica o último bit de cada conta, e dois jatos
// iguais acabam com os redemoinhos em lugares diferentes (`--caos` mostra quanto disso é do próprio
// solver: ele contra ele mesmo, com um parâmetro mudado em um milionésimo).
//
//   npm run parity                       todos os casos, na placa dedicada
//   npm run parity -- torch campfire     só esses
//   npm run parity -- --gpu=integrada    na placa integrada
//   npm run parity -- --caos             mostra também a sensibilidade de cada caso
//   npm run parity -- --sem-godot        usa a última gravação
//   npm run parity -- --gravar           guarda os números na página de comparação do site
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { open } from './chrome.mjs';
import { ENGINE, GODOT, TMP, WEB } from './paths.mjs';

/** Correlação mínima no passo 30 e diferença máxima do calor e da fuligem totais no fim (%). */
const LIMIT = { correlation: 0.995, total: 2 };
// Nos objetos, que queimam por 5 a 7 s, o que conta é quanto foi consumido e onde; as chamas de um
// instante qualquer variam mais que isso.
const BURNT = { correlation: 0.99, total: 2, flames: 10 };

const args = process.argv.slice(2);
const flag = (n) => args.find((a) => a.startsWith(`--${n}=`))?.split('=')[1];
const wanted = args.filter((a) => !a.startsWith('--'));
const dir = path.join(TMP, 'casos').replaceAll('\\', '/');

if (!args.includes('--sem-godot')) {
	const r = spawnSync(ENGINE, ['--path', GODOT, '--audio-driver', 'Dummy', '--position', '6000,3000', '--fixed-fps', '60', '--disable-vsync', '--resolution', '640x480',
		'--script', 'tools/cross/medir.gd', '--', dir, ...wanted, ...(flag('passos') ? [`--passos=${flag('passos')}`] : [])], { encoding: 'utf8' });
	const bad = `${r.stdout ?? ''}${r.stderr ?? ''}`.split('\n').filter((l) => /ERROR/.test(l) && !/still in use/.test(l));
	if (r.status !== 0 || bad.length) { console.error('O Godot não gravou os casos:', r.error?.message ?? '', bad.slice(0, 5).join('\n')); process.exit(1); }
}
const cases = (wanted.length ? wanted : fs.readdirSync(dir)).filter((c) => fs.existsSync(path.join(dir, c, 'info.json')));
const page = await open({ root: 'tests', url: '/solver.html', gpu: flag('gpu') ?? 'dedicada', define: { __CASES__: JSON.stringify(dir) } });
let failed = 0;
try {
	console.log('GPU:', await page.run(() => window.gpuName()));
	const rows = [];
	const kept = {};
	for (const c of cases) {
		const r = await page.run((c) => window.run(c), c);
		const total = r.field ? BURNT.flames : LIMIT.total;
		const ok = (r.early?.correlation ?? 1) >= LIMIT.correlation && Math.abs(r.end.heat) < total && Math.abs(r.end.soot) < total && !r.errors.length
			&& (!r.field || (r.field.correlation >= BURNT.correlation && Math.abs(r.field.soot) < BURNT.total));
		if (!ok) failed++;
		const row = { caso: c, 'igual no passo 30': +(r.early?.correlation ?? 1).toFixed(5), passos: r.steps, 'calor %': +r.end.heat.toFixed(3), 'fuligem %': +r.end.soot.toFixed(3), 'igual no fim': +r.end.correlation.toFixed(4), ...(r.field ? { 'queima igual': +r.field.correlation.toFixed(5), 'consumido %': +r.field.soot.toFixed(3) } : {}), ok: ok ? 'sim' : 'NÃO' };
		if (args.includes('--caos')) row['ele mesmo, no fim'] = +(await page.run((c) => window.chaos(c), c)).correlation.toFixed(4);
		rows.push(row);
		if (r.errors.length) console.log(c, r.errors);
		kept[c] = { steps: r.steps, same: +(r.early?.correlation ?? 1).toFixed(5), heat: +r.end.heat.toFixed(3), soot: +r.end.soot.toFixed(3), ...(r.field ? { burn: +r.field.correlation.toFixed(5), consumed: +r.field.soot.toFixed(3) } : {}) };
	}
	if (args.includes('--gravar')) fs.writeFileSync(path.join(WEB, 'examples/src/parity.json'), JSON.stringify({ gpu: await page.run(() => window.gpuName()), cases: kept }, null, '\t') + '\n');
	const s = await page.run(() => window.sparks(5));
	const same = s.alive > 50 && s.other === 0 && s.worst < 0.002;
	if (!same) failed++;
	console.table(rows);
	console.log(`Faíscas pela CPU (sem WebGPU) e pela GPU, 5 s: ${s.alive} no ar, diferença de até ${s.worst.toFixed(5)}${same ? '' : ` e ${s.other} só numa delas: NÃO`}`);
	console.log(failed ? `${failed} caso(s) fora do limite` : `Os ${rows.length} casos estão dentro do limite (${LIMIT.correlation} no passo 30, ${LIMIT.total}% no fim).`);
} catch (e) {
	failed++;
	console.error(e.message.slice(0, 3000), page.logs.slice(0, 12).join('\n'));
} finally {
	await page.close();
}
process.exit(failed ? 1 : 0);
