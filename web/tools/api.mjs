// Prova da API pública do pacote: OK ou FALHOU por item. Sai com erro se algo falhar.
//
//   npm run api               com WebGPU: a API (tests/api.ts) e as idas e vindas (tests/life.ts)
//   npm run api -- --webgl    no modo sem WebGPU
//   npm run api -- life som   só uma das páginas, e nela só os itens com esse nome
import { open } from './chrome.mjs';

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const pages = args.length ? args.splice(0, 1) : ['api', 'life'];
let failed = 0;
let count = 0;
for (const name of pages) {
	const page = await open({ root: 'tests', url: `/${name}.html`, size: [640, 360], webgpu: !process.argv.includes('--webgl') });
	try {
		const { out, errors } = await page.run((only) => window.run(only), args);
		for (const { ok, what } of out) console.log(`${ok ? 'OK    ' : 'FALHOU'}  ${what}`);
		for (const e of errors) console.log(e.slice(0, 900));
		failed += out.filter((x) => !x.ok).length;
		count += out.length;
	} catch (e) {
		console.error(e.message.slice(0, 2500));
		failed++;
	}
	const bad = page.logs.filter((l) => /^\[(error|exceção)/.test(l));
	if (bad.length) console.log(bad.slice(0, 5).join('\n').slice(0, 2500));
	failed += bad.length;
	await page.close();
}
console.log(failed ? `API: ${failed} falha(s)` : `API: tudo certo (${count} itens)`);
process.exit(failed ? 1 : 0);
