// A lógica em TypeScript é a do GDScript? Monta com os nós do pacote as cenas gravadas pelo medir.gd
// e compara, passo a passo, os parâmetros que cada nó manda para a GPU. Grava também a imagem, para
// ver ao lado da do Godot (web/.tmp/three/<caso>.png e web/.tmp/lado-a-lado.jpg). As explosões, com o
// sorteio das partículas igual nos dois, são comparadas pela imagem (web/.tmp/explosao.jpg).
//
//   npm run logic [-- caso ...]      usa a última gravação do `npm run parity`
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { open } from './chrome.mjs';
import { TMP } from './paths.mjs';

const args = process.argv.slice(2);
const wanted = args.filter((a) => !a.startsWith('--'));
const dir = path.join(TMP, 'casos').replaceAll('\\', '/');
const cases = (wanted.length ? wanted : fs.readdirSync(dir)).filter((c) => fs.existsSync(path.join(dir, c, 'info.json')));
const page = await open({ root: 'tests', url: '/scene.html', size: [640, 480], define: { __CASES__: JSON.stringify(dir) } });
let failed = 0;
const rows = [];
const shots = [];
try {
	for (const c of cases) {
		if (JSON.parse(fs.readFileSync(path.join(dir, c, 'info.json'), 'utf8')).shots?.length) {
			for (const n of await page.run((c) => window.blast(c), c)) {
				const bad = await page.run((n) => window.blastTo(n), n);
				await page.shot(path.join(TMP, 'three', `${c}_${n}.png`));
				shots.push(`${c}_${n}`);
				if (bad.length) { failed++; console.log(c, n, bad.join('\n').slice(0, 1800)); break; }
			}
			continue;
		}
		const r = await page.run((c) => window.play(c), c);
		await page.shot(path.join(TMP, 'three', `${c}.png`));
		const ok = r.wrong === 0 && r.sent >= r.steps && !r.errors.length;
		if (!ok) failed++;
		rows.push({ caso: c, passos: r.steps, 'campos diferentes': r.wrong, 'emissão Godot': +r.emission[0].toExponential(3), 'emissão aqui': +r.emission[1].toExponential(3), ok: ok ? 'sim' : 'NÃO' });
		if (r.burnt) console.log(c, 'em chamas e consumido: Godot', r.burnt.godot.map((x) => x.toFixed(4)).join(' '), '· aqui', r.burnt.here.map((x) => x.toFixed(4)).join(' '));
		if (args.includes('--luz')) console.log(c, 'Godot', JSON.stringify(r.godotLight), 'aqui', JSON.stringify(r.light));
		if (!ok) console.log(c, JSON.stringify({ first: r.first, sent: r.sent, errors: r.errors }, null, 1).slice(0, 1500));
	}
} catch (e) {
	failed++;
	console.error(e.message.slice(0, 2500), '\n' + page.logs.slice(0, 15).join('\n').slice(0, 3000));
} finally {
	await page.close();
}
if (rows.length) console.table(rows);
if (rows.length) spawnSync('python', ['-X', 'utf8', '-c', `
import sys, os
from PIL import Image, ImageDraw
tmp, cases = sys.argv[1], sys.argv[2:]
W, H, n = 320, 240, 3
rows = -(-len(cases) // n)
o = Image.new("RGB", (W * 2 * n + 10 * (n - 1), H * rows))
d = ImageDraw.Draw(o)
for i, c in enumerate(cases):
    x, y = (i % n) * (W * 2 + 10), (i // n) * H
    for k, f in enumerate((f"{tmp}/casos/{c}/godot.png", f"{tmp}/three/{c}.png")):
        if os.path.exists(f): o.paste(Image.open(f).convert("RGB").resize((W, H)), (x + k * W, y))
    d.text((x + 6, y + 4), c + "   Godot | three.js", fill=(255, 255, 255))
o.save(f"{tmp}/lado-a-lado.jpg", quality=88)
`, TMP.replaceAll('\\', '/'), ...rows.map((r) => r.caso)], { stdio: 'inherit' });
if (shots.length) {
	const r = spawnSync('python', ['-X', 'utf8', '-c', `
import sys
import numpy as np
from PIL import Image, ImageFilter
tmp, shots = sys.argv[1], sys.argv[2:]
o = Image.new("RGB", (480 * len(shots), 720))
worst = 0
for i, s in enumerate(shots):
    c, n = s.rsplit("_", 1)
    a, b = Image.open(f"{tmp}/casos/{c}/godot_{n}.png").convert("RGB"), Image.open(f"{tmp}/three/{s}.png").convert("RGB")
    # borrada: um pixel de uma faísca para o lado não conta
    d = np.abs(np.asarray(a.filter(ImageFilter.GaussianBlur(4))).astype(float) - np.asarray(b.filter(ImageFilter.GaussianBlur(4)))).mean()
    worst = max(worst, d)
    print(f"{s}: diferença média {d:.2f} de 255")
    for k, im in enumerate((a, b)): o.paste(im.resize((480, 360)), (480 * i, 360 * k))
o.save(f"{tmp}/explosao.jpg", quality=90)
sys.exit(int(worst > 3))
`, TMP.replaceAll('\\', '/'), ...shots], { stdio: 'inherit' });
	if (r.status) failed++;
}
console.log(failed ? `${failed} caso(s) com problema` : `Os ${rows.length} casos mandam para a GPU os mesmos números que o Godot.`);
process.exit(failed ? 1 : 0);
