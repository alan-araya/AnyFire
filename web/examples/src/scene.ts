// Abre a cena pedida no endereço (?scene=campfire).
import type { Demo } from './demo.js';
import { SCENES, type SceneId } from './catalog.js';
import { notice } from './hud.js';
import { tr } from './i18n.js';

const LOAD: Record<string, () => Promise<{ default: new (id: SceneId) => Demo }>> = {
	gallery: () => import('./scenes/gallery.js'),
	torch: () => import('./scenes/torch.js'),
	campfire: () => import('./scenes/campfire.js'),
	fireball: () => import('./scenes/fireball.js'),
	explosion: () => import('./scenes/explosion.js'),
	objects: () => import('./scenes/objects.js'),
	house: () => import('./scenes/objects.js'),
	flamethrower: () => import('./scenes/flamethrower.js'),
	hundred: () => import('./scenes/hundred.js'),
};

const id = (new URLSearchParams(location.search).get('scene') ?? 'gallery') as SceneId;
const info = SCENES.find((s) => s.id === id);
document.title = `AnyFire · ${tr(info?.title ?? id)}`;
try {
	const Scene = (await LOAD[id]!()).default;
	const demo = new Scene(id);
	Object.assign(window, { demo });
	await demo.start();
	Object.assign(window, { running: true });
} catch (e) {
	console.error(e);
	notice(tr('This scene could not start.'), e instanceof Error ? e.message : String(e));
}
