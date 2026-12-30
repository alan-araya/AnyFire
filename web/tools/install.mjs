// Dá para instalar o pacote num projeto vazio e seguir o README? Empacota como o npm faria, instala numa
// pasta nova, roda TODOS os trechos de código do README ali dentro, gera o build e abre no navegador.
//
//   npm run install-test               (os pacotes vêm do cache do npm quando já foram baixados)
//   npm run install-test -- --webgl
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { open } from './chrome.mjs';
import { PACKAGE, TMP, WEB } from './paths.mjs';

const home = path.join(TMP, 'instalar');
const project = path.join(home, 'projeto');
const run = (command, cwd) => {
	const r = spawnSync(command, { cwd, shell: true, encoding: 'utf8' });
	if (r.status) { console.error(command + '\n' + (r.stdout + r.stderr).slice(-2500)); process.exit(1); }
	return r.stdout;
};
fs.rmSync(home, { recursive: true, force: true });
fs.mkdirSync(path.join(project, 'src'), { recursive: true });

// ---- o pacote, como iria para o npm
const packed = JSON.parse(run(`npm pack --json --pack-destination "${home}"`, PACKAGE).replace(/^[^[]*/, ''))[0];
console.log(`${packed.filename}: ${packed.entryCount} arquivos, ${(packed.size / 1e6).toFixed(1)} MB (${(packed.unpackedSize / 1e6).toFixed(1)} MB abertos)`);

// ---- um projeto vazio que segue o README
const versions = JSON.parse(fs.readFileSync(path.join(WEB, 'package.json'), 'utf8')).devDependencies;
const rapier = JSON.parse(fs.readFileSync(path.join(WEB, 'node_modules/@dimforge/rapier3d-compat/package.json'), 'utf8')).version;
fs.writeFileSync(path.join(project, 'package.json'), JSON.stringify({ name: 'projeto', private: true, type: 'module' }));
run(`npm install --prefer-offline --no-audit --no-fund "${path.join(home, packed.filename)}" three@${versions.three} @dimforge/rapier3d-compat@${rapier} vite@${versions.vite} typescript@${versions.typescript} @types/three@${versions['@types/three']}`, project);
run('npx anyfire-assets public/anyfire', project);
fs.copyFileSync(path.join(WEB, '../godot/addons/anyfire/profiles/arcane.tres'), path.join(project, 'public/my_fire.tres'));

const [first, ...others] = [...fs.readFileSync(path.join(PACKAGE, 'README.md'), 'utf8').matchAll(/^( *)```js\n([\s\S]*?)^ *```/gm)].map((m) => m[2].replace(new RegExp('^' + m[1], 'gm'), ''));
// Cada trecho vira uma função; o que ele usa sem declarar (o caixote, o alvo, o jogador) vem de fora.
const context = ['renderer', 'scene', 'camera', 'server', 'crate', 'hit', 'splash', 'player', 'health', 'delta', 'burnable', 'walls', 'crates', 'body', 'physics'];
const imports = new Set(["import { Mesh, BoxGeometry, MeshStandardMaterial, Scene, Vector3 } from 'three/webgpu';", "import { AnyFire, AnyFireBurnable, AnyFireServer } from 'anyfire';", "import RAPIER from '@dimforge/rapier3d-compat';"]);
const have = new Map();
const parts = others.map((code, i) => {
	const body = code.replace(/^import (.*?) from '(.*?)';$/gm, (line, what, from) => {
		for (const name of what.replace(/[{}]/g, '').split(',').map((x) => x.trim())) have.set(name, `import ${what.startsWith('{') ? `{ ${name} }` : name} from '${from}';`);
		return '';
	});
	const own = context.filter((n) => !new RegExp(`(?:const|let) ${n}\\b`).test(body));
	const names = [...body.matchAll(/^(?:const|let) (\w+)/gm)].map((m) => m[1]);
	return `async function trecho${i + 1}(c) {\n\tlet { ${own.join(', ')} } = c;\n${body.replace(/^/gm, '\t')}\n\treturn { health, ${[...new Set(names)].join(', ')} };\n}`.replace('return { health, }', 'return { health }');
});
const known = new Set([...imports].flatMap((l) => l.match(/import (.*?) from/)[1].replace(/[{}]/g, '').split(',').map((x) => x.trim())));
const lines = [...imports, ...[...have].filter(([n]) => !known.has(n)).map(([, l]) => l)];
fs.writeFileSync(path.join(project, 'src/main.js'), first + `
// ---- daqui em diante, o teste
const mod = await import('./trechos.js');
window.result = await mod.todos({ renderer, scene, camera, server });
window.ready = true;
`);
fs.writeFileSync(path.join(project, 'src/trechos.js'), `${lines.join('\n')}

${parts.join('\n\n')}

export async function todos(given) {
	const box = () => new Mesh(new BoxGeometry(0.6, 0.6, 0.6), new MeshStandardMaterial({ color: 0x8a5a2b }));
	await RAPIER.init();
	const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
	const crate = box();
	crate.position.set(-1.2, 0.3, 0);
	given.scene.add(crate);
	const burning = new AnyFireBurnable();
	const other = box();
	other.position.set(1.4, 0.3, -0.5);
	other.add(burning);
	given.scene.add(other);
	const hit = { point: new Vector3(-1.2, 0.3, 0.3) };
	const c = { ...given, crate, hit, splash: { point: new Vector3(9, 9, 9) }, player: { position: new Vector3(0, 0.5, 0) }, health: 100, delta: 1 / 60, burnable: burning, walls: box(), crates: box(), body: world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()), physics: null };
	await given.server.ready;
	const out = [];
	for (const f of [${parts.map((_, i) => `trecho${i + 1}`).join(', ')}]) {
		// (um trecho que cria outro servidor ganha outra cena)
		const r = await f(/new AnyFireServer/.test(f) ? { ...c, scene: new Scene() } : c);
		out.push(r);
		if (r.post) r.post.render();
		await new Promise((ok) => setTimeout(ok, 700));
	}
	await new Promise((ok) => setTimeout(ok, 1500));
	const [{ torch, burnable, ball }] = out;
	return { trechos: out.length, apagada: !torch.isBurning(), queima: burnable.burning > 0 || burnable.consumed > 0, voou: ball.parent === null || ball.position.length() > 1, perfil: out.some((x) => x.mine?.tint?.length === 3), fallback: given.server.fallback, fogos: given.server.all.length };
}
`);
fs.writeFileSync(path.join(project, 'index.html'), '<!doctype html><meta charset="utf-8"><title>Projeto</title><link rel="icon" href="data:,"><style>body{margin:0}</style><script type="module" src="./src/main.js"></script>\n');
// os tipos, num projeto rigoroso
fs.writeFileSync(path.join(project, 'src/tipos.ts'), `import { AnyFire, AnyFireBurnable, AnyFireProfile, AnyFireServer, type PhysicsAdapter, type ProfileData } from 'anyfire';
import { RapierPhysics } from 'anyfire/rapier';
import { type PerspectiveCamera, type Scene, Vector3, type WebGPURenderer } from 'three/webgpu';

export async function use(renderer: WebGPURenderer, scene: Scene, camera: PerspectiveCamera): Promise<void> {
	const server = new AnyFireServer(renderer, scene, camera, { quality: 'high', ground: 0 });
	const fire = new AnyFire({ profile: 'torch', mode: 'card', lightScale: 2 });
	fire.addEventListener('finished', () => { fire.play(); });
	const b = new AnyFireBurnable({ vanishing: ['Leaves'] });
	b.addEventListener('burnProgress', (e) => { console.log(e.consumed.toFixed(2)); });
	(await server.prefab('fireball')).launch(new Vector3(), new Vector3(0, 0, -9));
	(await server.prefab('campfire')).fire.intensity = 0.5;
	const change: Partial<ProfileData> = { shape: 'jet' };
	fire.profile = new AnyFireProfile('rocket', change);
	const adapter: PhysicsAdapter = { raycast: () => null };
	console.log(adapter, RapierPhysics);
	// @ts-expect-error: um nome que não existe
	new AnyFire('nada');
	scene.add(fire, b);
}
`);
fs.writeFileSync(path.join(project, 'tsconfig.json'), JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'ESNext', moduleResolution: 'bundler', lib: ['ES2023', 'DOM'], strict: true, noEmit: true, exactOptionalPropertyTypes: true, noUncheckedIndexedAccess: true, types: [] }, include: ['src/tipos.ts'] }));
const types = spawnSync('npx tsc', { cwd: project, shell: true, encoding: 'utf8' }).stdout.split('\n').filter((l) => /^src|anyfire/.test(l));
run('npx vite build --base ./', project);

// ---- e abre
const page = await open({ site: path.join(project, 'dist'), url: null, size: [960, 540], webgpu: !process.argv.includes('--webgl') });
let failed = 0;
try {
	await page.go('/AnyFire/index.html');
	await page.until(() => window.ready, 60);
	const r = await page.run(() => window.result);
	console.log(JSON.stringify(r));
	if (!r.queima || !r.voou || !r.perfil || r.trechos !== others.length) failed++;
	await page.shot(path.join(home, 'projeto.png'));
} catch (e) {
	failed++;
	console.error(e.message.slice(0, 1500));
}
const bad = page.logs.filter((l) => /^\[(error|exceção|rede|warning)/.test(l) && !/powerPreference/.test(l));
await page.close();
if (bad.length) { failed++; console.log(bad.slice(0, 6).join('\n').slice(0, 2500)); }
if (types.length) { failed++; console.log('Tipos:\n' + types.slice(0, 12).join('\n')); }
console.log(failed ? 'O README não se sustenta num projeto vazio.' : `Instalado do zero: os ${others.length + 1} trechos do README rodam, com build e tipos.`);
process.exit(failed ? 1 : 0);
