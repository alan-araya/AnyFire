import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const WEB = path.dirname(fileURLToPath(import.meta.url));
const ASSETS = path.join(WEB, 'anyfire/assets');
const TYPES = { '.glb': 'model/gltf-binary', '.webp': 'image/webp', '.mp3': 'audio/mpeg' };

/** Modelos e sons do pacote em /anyfire/, sem copiar nada durante o desenvolvimento. */
const packageAssets = () => {
	let out = '';
	return {
		name: 'anyfire-assets',
		configResolved(c) { out = path.resolve(c.root, c.build.outDir, 'anyfire'); },
		configureServer(server) {
			server.middlewares.use('/anyfire', (q, r, next) => {
				const file = path.join(ASSETS, decodeURIComponent((q.url ?? '').split('?')[0]));
				if (!file.startsWith(ASSETS) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { next(); return; }
				r.setHeader('content-type', TYPES[path.extname(file)] ?? 'application/octet-stream');
				fs.createReadStream(file).pipe(r);
			});
		},
		closeBundle() { if (this.meta.watchMode !== true && out) fs.cpSync(ASSETS, out, { recursive: true }); },
	};
};

/** O que os exemplos e os testes têm em comum. */
export const settings = (root) => ({
	root,
	base: './',
	publicDir: path.join(WEB, 'examples/public'),
	resolve: { alias: [{ find: /^anyfire$/, replacement: path.join(WEB, 'anyfire/src/index.ts') }, { find: 'anyfire/rapier', replacement: path.join(WEB, 'anyfire/src/rapier.ts') }] },
	server: { fs: { allow: [path.join(WEB, '..')] } },
	optimizeDeps: { include: ['three/webgpu', 'three/tsl', 'three/addons/tsl/display/BloomNode.js', 'three/addons/tsl/display/FXAANode.js', 'three/addons/lighting/ClusteredLighting.js', 'three/addons/loaders/GLTFLoader.js', '@dimforge/rapier3d-compat'] },
	cacheDir: path.join(WEB, 'node_modules/.vite', path.basename(root)),
	plugins: [packageAssets()],
});

const EXAMPLES = path.join(WEB, 'examples');
export default defineConfig({
	...settings(EXAMPLES),
	build: {
		outDir: path.join(WEB, 'dist'),
		emptyOutDir: true,
		target: 'es2022',
		chunkSizeWarningLimit: 1500,
		// o three.js e o Rapier vão dentro do site, e a licença deles pede que o aviso vá junto
		license: { fileName: 'licenses.txt' },
		rollupOptions: { input: Object.fromEntries(['index', 'scene', 'editor', 'compare'].map((n) => [n, path.join(EXAMPLES, n + '.html')])) },
	},
});
