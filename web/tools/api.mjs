// Prova da API pública do pacote (tests/api.ts): OK ou FALHOU por item. Sai com erro se algo falhar.
//
//   npm run api               com WebGPU
//   npm run api -- --webgl    no modo sem WebGPU
import { open } from './chrome.mjs';

const page = await open({ root: 'tests', url: '/api.html', size: [640, 360], webgpu: !process.argv.includes('--webgl') });
let failed = 1;
try {
	const { out, errors } = await page.run(() => window.run());
	for (const { ok, what } of out) console.log(`${ok ? 'OK    ' : 'FALHOU'}  ${what}`);
	for (const e of errors) console.log(e.slice(0, 900));
	failed = out.filter((x) => !x.ok).length;
	console.log(failed ? `API: ${failed} falha(s)` : `API: tudo certo (${out.length} itens)`);
} catch (e) {
	console.error(e.message.slice(0, 2500));
}
const bad = page.logs.filter((l) => /^\[(error|exceção)/.test(l));
if (bad.length) console.log(bad.slice(0, 5).join('\n').slice(0, 2500));
await page.close();
process.exit(failed || bad.length ? 1 : 0);
