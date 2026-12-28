// Onde fica cada coisa.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ROOT = path.resolve(WEB, '..');
export const GODOT = path.join(ROOT, 'godot');
export const ADDON = path.join(GODOT, 'addons/anyfire');
export const KERNELS = path.join(ADDON, 'shaders/compute');
export const SHADERS = path.join(ADDON, 'shaders');
export const SHARED = path.join(ROOT, 'shared');
export const PACKAGE = path.join(WEB, 'anyfire');
export const GENERATED = path.join(PACKAGE, 'src/generated');
/** Arquivos temporários dos testes (fora do git). */
export const TMP = path.join(WEB, '.tmp');
/** O executável do Godot, para os testes que comparam as duas engines. */
export const ENGINE = process.env.GODOT ?? 'D:/Godot Global/Godot_4.8_Engine/Godot_v4.8-stable_win64_console.exe';
export const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
