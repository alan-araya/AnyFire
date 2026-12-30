// Compila o pacote para o npm: web/anyfire/dist, com os tipos, mais a licença ao lado.
//
//   npm run package
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { PACKAGE, WEB } from './paths.mjs';

const dist = path.join(PACKAGE, 'dist');
fs.rmSync(dist, { recursive: true, force: true });
const r = spawnSync(process.execPath, [path.join(WEB, 'node_modules/typescript/bin/tsc'), '-p', path.join(PACKAGE, 'tsconfig.build.json')], { stdio: 'inherit' });
if (r.status) process.exit(r.status);
fs.copyFileSync(path.join(WEB, '../LICENSE'), path.join(PACKAGE, 'LICENSE'));
console.log(`Pacote compilado em ${path.relative(process.cwd(), dist) || dist}.`);
