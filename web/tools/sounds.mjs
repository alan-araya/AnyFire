// Confere no navegador os sons do pacote: cada laço tem de emendar em som contínuo, com o atraso que o
// decodificador do Chrome tiver, e na galeria só se ouve o fogo que está perto.
//
//   npm run sounds
import fs from 'node:fs';
import { open } from './chrome.mjs';

const page = await open({ root: 'examples', url: '/scene.html?scene=gallery&q=low&hud=0', size: [640, 360] });
await page.until(() => window.running, 40);
const SOUNDS = Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(new URL('./assets.json', import.meta.url), 'utf8')).sounds));
const loops = await page.run(async (SOUNDS) => {
	const out = [];
	for (const [name, info] of Object.entries(SOUNDS)) {
		const data = await (await fetch(`/anyfire/sounds/${name}.mp3`)).arrayBuffer();
		const b = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(data);
		const x = b.getChannelData(0);
		const row = { name, seconds: +b.duration.toFixed(3), peak: +x.reduce((m, v) => Math.max(m, Math.abs(v)), 0).toFixed(2) };
		if (info.loop) {
			const a = Math.round((info.loop + 0.03) * b.sampleRate);
			const z = a + Math.round(info.seconds * b.sampleRate);
			const n = Math.round(0.03 * b.sampleRate);
			let [ab, aa, bb] = [0, 0, 0];
			for (let i = -n; i < n; i++) { ab += x[a + i] * x[z + i]; aa += x[a + i] ** 2; bb += x[z + i] ** 2; }
			row.match = +(ab / Math.sqrt(aa * bb)).toFixed(4);
			// o degrau na emenda, comparado ao passo normal entre duas amostras
			let step = 0;
			for (let i = a; i < z; i++) step += (x[i + 1] - x[i]) ** 2;
			row.click = +(Math.abs(x[z] - x[a]) / Math.sqrt(step / (z - a))).toFixed(2);
		}
		out.push(row);
	}
	return out;
}, SOUNDS);
console.table(loops);
const heard = [];
for (let i = 0; i < 3; i++) {
	heard.push(await page.run(async () => {
		const { demo } = window;
		demo.server.sounds.enabled = true;
		await new Promise((ok) => setTimeout(ok, 1800));
		const input = demo.camera.children.find((c) => c.type === 'AudioListener');
		const meter = input.context.createAnalyser();
		input.getInput().connect(meter);
		meter.fftSize = 8192;
		await new Promise((ok) => setTimeout(ok, 400));
		const x = new Float32Array(meter.fftSize);
		meter.getFloatTimeDomainData(x);
		const row = { item: demo.items[demo.index].name, vozes: demo.server.sounds.voices, volume: +Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length).toFixed(4) };
		demo.key('ArrowRight');
		return row;
	}));
}
console.table(heard);
const bad = loops.filter((l) => l.match !== undefined && (l.match < 0.97 || l.click > 4)).map((l) => l.name);
// (as velas não têm som)
const mute = heard.filter((h) => (h.volume < 1e-4) !== (h.item === 'Vela')).map((h) => h.item);
await page.close();
if (bad.length || mute.length) { console.log('FALHOU', bad, mute); process.exit(1); }
console.log('OK');
