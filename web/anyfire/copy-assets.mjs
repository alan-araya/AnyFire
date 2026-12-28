#!/usr/bin/env node
// Copies the models, pictures and sounds of AnyFire to a folder that your site serves:
//
//     npx anyfire-assets public/anyfire
import { cpSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [to] = process.argv.slice(2);
if (!to || to.startsWith('-')) {
	console.error('Where to? For example: npx anyfire-assets public/anyfire');
	process.exit(1);
}
cpSync(fileURLToPath(new URL('./assets', import.meta.url)), resolve(to), { recursive: true });
console.log(`The files of AnyFire are in ${resolve(to)}. Give the server their address: new AnyFireServer(renderer, scene, camera, { assets: '/anyfire/' })`);
