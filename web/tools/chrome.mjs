// Um Chrome separado, sem janela e com perfil próprio, comandado pelo DevTools Protocol. O endereço
// é o de um servidor do Vite, que entrega o TypeScript do pacote sem precisar compilar antes.
//
//   const page = await open({ root: 'tests', url: '/parity.html', gpu: 'integrada' });
//   await page.run((x) => window.test(x), 3);
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';
import { CHROME, WEB } from './paths.mjs';
import { settings } from '../vite.config.mjs';

/** O número que o Windows dá à placa integrada nesta partida (muda quando o PC reinicia). */
function integrated() {
	const text = execFileSync('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\DirectX', '/s'], { encoding: 'utf8' });
	for (const part of text.split(/\r?\n\r?\n/)) {
		if (!/Description\s+REG_SZ\s+(Intel|AMD Radeon\(TM\) Graphics)/i.test(part)) continue;
		return Number(BigInt(part.match(/AdapterLuid\s+REG_QWORD\s+(0x[0-9a-f]+)/i)[1]) & 0xffffffffn);
	}
	throw new Error('não achei a placa integrada no registro');
}

export async function open({ root, url = '/', size = [1280, 720], gpu = 'dedicada', webgpu = true, flags = [], define = {} } = {}) {
	const server = await createServer({ ...settings(path.resolve(WEB, root)), configFile: false, logLevel: 'error', define, server: { ...settings(path.resolve(WEB, root)).server, port: 0, host: '127.0.0.1', hmr: false, watch: null, forwardConsole: false } });
	await server.listen();
	const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
	const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'anyfire-chrome-'));
	const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--mute-audio', '--hide-scrollbars',
		'--autoplay-policy=no-user-gesture-required', '--enable-webgpu-developer-features', `--window-size=${size.join()}`,
		gpu === 'integrada' ? `--use-adapter-luid=0,${integrated()}` : '--force_high_performance_gpu', ...flags, 'about:blank'], { stdio: 'ignore' });
	let port = null;
	for (let i = 0; i < 100 && !port; i++) {
		await new Promise((ok) => setTimeout(ok, 100));
		try { port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch { /* ainda abrindo */ }
	}
	const tab = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page');
	const ws = new WebSocket(tab.webSocketDebuggerUrl);
	await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
	let id = 0;
	const wait = new Map();
	const logs = [];
	ws.onmessage = (m) => {
		const d = JSON.parse(m.data);
		if (d.id) { wait.get(d.id)?.(d); wait.delete(d.id); }
		if (d.method === 'Runtime.consoleAPICalled' && !/^\[vite\]/.test(d.params.args[0]?.value ?? '')) logs.push(`[${d.params.type}] ` + d.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
		if (d.method === 'Runtime.exceptionThrown') logs.push('[exceção] ' + (d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text));
		if (d.method === 'Log.entryAdded' && d.params.entry.level === 'error') logs.push(`[rede] ${d.params.entry.text} ${d.params.entry.url ?? ''}`);
		if (d.method === 'Page.loadEventFired') wait.get('load')?.();
	};
	const send = (method, params = {}) => new Promise((ok) => { const n = ++id; wait.set(n, ok); ws.send(JSON.stringify({ id: n, method, params })); });
	await send('Runtime.enable');
	await send('Log.enable');
	await send('Page.enable');
	// um navegador sem WebGPU não tem navigator.gpu
	if (!webgpu) await send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined });` });
	await send('Emulation.setDeviceMetricsOverride', { width: size[0], height: size[1], deviceScaleFactor: 1, mobile: false });
	const page = {
		origin, logs, send,
		async go(to) {
			const l = new Promise((ok) => wait.set('load', ok));
			await send('Page.navigate', { url: origin + to });
			await l;
		},
		/** Chama uma função na página. Os argumentos e o resultado passam por JSON. */
		async run(fn, ...args) {
			const r = await send('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true, userGesture: true });
			if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text);
			return r.result?.result?.value;
		},
		/** Espera até a função devolver algo verdadeiro. */
		async until(fn, seconds = 30, ...args) {
			const end = Date.now() + seconds * 1000;
			while (Date.now() < end) {
				const v = await page.run(fn, ...args);
				if (v) return v;
				await new Promise((ok) => setTimeout(ok, 100));
			}
			throw new Error('tempo esgotado: ' + fn + '\n' + logs.slice(-15).join('\n'));
		},
		async shot(file, clip) {
			const r = await send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
			fs.mkdirSync(path.dirname(file), { recursive: true });
			fs.writeFileSync(file, Buffer.from(r.result.data, 'base64'));
		},
		async mouse(type, x, y, button = 'left', more = {}) {
			await send('Input.dispatchMouseEvent', { type, x, y, button, clickCount: type === 'mouseMoved' ? 0 : 1, ...more });
		},
		async key(key, code = key, down = true) {
			await send('Input.dispatchKeyEvent', { type: down ? 'keyDown' : 'keyUp', key, code, ...(down && key.length === 1 ? { text: key } : {}) });
		},
		async close() {
			await Promise.race([send('Browser.close'), new Promise((ok) => setTimeout(ok, 1500))]);
			ws.close();
			chrome.kill();
			await server.close();
			for (let i = 0; i < 10; i++) {
				try { fs.rmSync(profile, { recursive: true, force: true }); break; } catch { await new Promise((ok) => setTimeout(ok, 200)); }
			}
		},
	};
	if (url) await page.go(url);
	return page;
}
