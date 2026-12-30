// Um perfil feito no navegador abre no Godot, e o que o Godot grava volta igual? Escreve os 14 perfis e
// mais um inventado em .tres, o Godot abre, confere e grava de novo, e o navegador lê de volta.
//
//   npm run profiles
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { open } from './chrome.mjs';
import { ENGINE, GODOT, TMP } from './paths.mjs';

const dir = path.join(TMP, 'perfis').replaceAll('\\', '/');
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
const page = await open({ root: 'tests', url: '/profiles.html' });
let failed = 0;
try {
	const made = await page.run(() => window.write());
	for (const [name, text] of Object.entries(made)) fs.writeFileSync(path.join(dir, name + '.tres'), text);
	const r = spawnSync(ENGINE, ['--headless', '--path', GODOT, '--script', 'tools/cross/perfis.gd', '--', dir], { encoding: 'utf8' });
	const said = (r.stdout + r.stderr).split('\n').filter((l) => /^PERFI|ERROR/.test(l));
	console.log(said.join('\n').trim());
	if (r.status !== 0 || said.some((l) => /ERROR/.test(l))) failed++;
	const back = Object.fromEntries(Object.keys(made).map((n) => [n, fs.readFileSync(path.join(dir, 'godot', n + '.tres'), 'utf8')]));
	const wrong = await page.run((b) => window.read(b), back);
	if (wrong.length) { failed++; console.log(wrong.slice(0, 12).join('\n')); }
	console.log(failed ? 'Os perfis não atravessam inteiros.' : `Os ${Object.keys(made).length} perfis vão e voltam iguais.`);
} catch (e) {
	failed++;
	console.error(e.message.slice(0, 2000), page.logs.slice(0, 6).join('\n'));
}
await page.close();
process.exit(failed ? 1 : 0);
