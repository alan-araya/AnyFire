import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const WEB = path.dirname(fileURLToPath(import.meta.url));

/** O que os exemplos e os testes têm em comum. */
export const settings = (root) => ({
	root,
	resolve: { alias: { anyfire: path.join(WEB, 'anyfire/src/index.ts') } },
	server: { fs: { allow: [path.join(WEB, '..')] } },
	optimizeDeps: { include: ['three/webgpu', 'three/tsl'] },
	cacheDir: path.join(WEB, 'node_modules/.vite', path.basename(root)),
});

export default defineConfig(settings(path.join(WEB, 'examples')));
