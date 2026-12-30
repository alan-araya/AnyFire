// As imagens do site de exemplos: as miniaturas do menu, tiradas desta versão, e os pares da página de
// comparação, com os mesmos passos e parâmetros nas duas engines.
//
//   npm run pictures                        tudo
//   npm run pictures -- menu [cena ...]     só as miniaturas (explosão e bola variam: tire algumas e escolha)
//   npm run pictures -- compare [caso ...]  só os pares (roda antes o medir.gd no Godot)
//
// (menu/dracarys.webp é uma captura do projeto original, docs/media/screenshot-frontal-inferno.webp)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { open } from './chrome.mjs';
import { ENGINE, GODOT, ROOT, TMP, WEB } from './paths.mjs';

const PUBLIC = path.join(WEB, 'examples/public');
const [what, ...only] = process.argv.slice(2);
/** cena: segundo da foto, argumentos do endereço, e o corte: centro x, centro y e largura, em fração da foto. */
const MENU = {
	gallery: [4, 'cam=5.9,1.55,2.3,13.5,0.95,-0.3', 0.36, 0.52, 0.7],
	torch: [4.3, 'auto=1&cam=0,1.75,1.75,0,1.72,0', 0.52, 0.5, 0.8],
	campfire: [5, 'auto=1&cam=1.15,0.75,1.75,0,0.55,0', 0.5, 0.5, 0.7],
	fireball: [1.4, 'auto=1&cam=2.6,1.35,1.2,-2.2,1.15,-0.8', 0.52, 0.47, 0.86],
	explosion: [1.75, 'auto=1&cam=-4,1.7,16,1.4,3.4,-1', 0.48, 0.44, 0.68],
	objects: [9, 'auto=1&cam=-3.9,1.5,6.2,-1.3,2.3,-1.2', 0.5, 0.44, 0.94],
	house: [9, 'auto=1&cam=-5.4,1.9,9.4,-0.2,3.1,0', 0.5, 0.46, 0.8],
	flamethrower: [4.2, 'auto=1&cam=-1.7,1.6,3.7,-0.4,1.0,-2', 0.45, 0.5, 0.86],
	hundred: [6.5, 'auto=1', 0.5, 0.5, 1],
};
/** Os pares e a lente de cada um (graus). Das explosões, o quadro. */
const COMPARE = { campfire: 33, torch: 29, blast_ground_48: 42, flamethrower: 23, gas_burner: 25, arcane: 31, burn_tree: 32, card_torch: 36 };

function convert(jobs) {
	const r = spawnSync('python', ['-X', 'utf8', '-c', `
import sys, json
from PIL import Image
for src, out, w, h, cut in json.loads(sys.argv[1]):
    im = Image.open(src).convert("RGB")
    if cut:
        x, y, z = cut
        cw = im.width * z
        ch = min(cw * h / w, im.height)
        l = min(max(im.width * x - cw / 2, 0), im.width - cw)
        t = min(max(im.height * y - ch / 2, 0), im.height - ch)
        im = im.crop((round(l), round(t), round(l + cw), round(t + ch)))
    im.resize((w, h), Image.LANCZOS).save(out, quality=86, method=6)
`, JSON.stringify(jobs)], { stdio: 'inherit' });
	if (r.status) process.exit(1);
}

if (!what || what === 'menu') {
	const dir = path.join(TMP, 'miniaturas');
	const names = only.length ? only : Object.keys(MENU);
	const page = await open({ root: 'examples', url: null, size: [1600, 900] });
	for (const id of names) {
		await page.go(`/scene.html?scene=${id}&hud=0&q=high&${MENU[id][1]}`);
		await page.until(() => window.running, 40);
		await page.run((s) => window.demo.advance(s), MENU[id][0]);
		await new Promise((ok) => setTimeout(ok, 150));
		await page.shot(path.join(dir, id + '.png'));
		console.log('miniatura', id);
	}
	fs.mkdirSync(path.join(PUBLIC, 'menu'), { recursive: true });
	if (!only.length) {
		await page.go('/editor.html#campfire');
		await page.until(() => window.ready, 40);
		await new Promise((ok) => setTimeout(ok, 4000));
		await page.shot(path.join(dir, 'editor.png'));
		convert([[path.join(dir, 'editor.png'), path.join(PUBLIC, 'menu/editor.webp'), 640, 290, [0.62, 0.55, 0.76]]]);
	}
	await page.close();
	convert(names.map((id) => [path.join(dir, id + '.png'), path.join(PUBLIC, 'menu', id + '.webp'), 640, 290, MENU[id].slice(2)]));
}

if (!what || what === 'compare') {
	const dir = path.join(TMP, 'comparar').replaceAll('\\', '/');
	const names = only.length ? only : Object.keys(COMPARE);
	const cut = (n) => n.match(/^(blast_\w+)_(\d+)$/);
	for (const n of names) {
		spawnSync(ENGINE, ['--path', GODOT, '--audio-driver', 'Dummy', '--position', '6000,3000', '--fixed-fps', '60', '--disable-vsync', '--resolution', '960x720',
			'--script', 'tools/cross/medir.gd', '--', dir, cut(n)?.[1] ?? n, '--agx', `--fov=${COMPARE[n]}`], { stdio: 'ignore' });
	}
	const page = await open({ root: 'tests', url: '/scene.html', size: [960, 720], define: { __CASES__: JSON.stringify(dir) } });
	const jobs = [];
	fs.mkdirSync(path.join(PUBLIC, 'compare'), { recursive: true });
	for (const n of names) {
		const [, blast, frame] = cut(n) ?? [];
		if (blast) {
			await page.run((c) => window.blast(c), blast);
			await page.run((f) => window.blastTo(f, true), Number(frame));
		} else await page.run((c) => window.play(c, { film: true }), n);
		await page.shot(path.join(dir, n, 'three.png'));
		jobs.push([blast ? `${dir}/${blast}/godot_${frame}.png` : `${dir}/${n}/godot.png`, path.join(PUBLIC, 'compare', n + '_godot.webp'), 960, 720, null], [`${dir}/${n}/three.png`, path.join(PUBLIC, 'compare', n + '_three.webp'), 960, 720, null]);
		console.log('par', n);
	}
	await page.close();
	convert(jobs);
	// a miniatura do menu: metade de cada
	spawnSync('python', ['-X', 'utf8', '-c', `
import sys
from PIL import Image, ImageDraw
d, out = sys.argv[1:3]
a, b = (Image.open(f"{d}/blast_ground_48_{k}.webp").convert("RGB") for k in ("godot", "three"))
a.paste(b.crop((480, 0, 960, 720)), (480, 0))
ImageDraw.Draw(a).rectangle((476, 0, 484, 720), fill=(255, 146, 56))
a.crop((0, 110, 960, 545)).resize((640, 290), Image.LANCZOS).save(out, quality=86, method=6)
# a figura dos READMEs: três fogos, metade de cada engine
o = Image.new("RGB", (1800 + 24, 600), (255, 255, 255))
for i, n in enumerate(("campfire", "blast_ground_48", "flamethrower")):
    g, t = (Image.open(f"{d}/{n}_{k}.webp").convert("RGB") for k in ("godot", "three"))
    g.paste(t.crop((480, 0, 960, 720)), (480, 0))
    ImageDraw.Draw(g).rectangle((478, 0, 481, 720), fill=(255, 146, 56))
    o.paste(g.crop((120, 0, 840, 720)).resize((600, 600), Image.LANCZOS), (612 * i, 0))
o.save(sys.argv[3], quality=88)
`, path.join(PUBLIC, 'compare'), path.join(PUBLIC, 'menu/compare.webp'), path.join(ROOT, 'docs/media/anyfire-engines.jpg')], { stdio: 'inherit' });
}
