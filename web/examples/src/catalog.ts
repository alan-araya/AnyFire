// As cenas, na ordem do menu e da tecla Tab. `source` é o nome dela no shared/scenes.json; `title` e
// `text` são os do menu, em inglês: o próprio texto é a chave da tradução (ver i18n.ts).
export const SCENES = [
	{ id: 'gallery', source: 'galeria', title: 'Gallery', text: 'Every ready-made fire, from candle to rocket' },
	{ id: 'torch', source: 'tocha', title: 'Hand torch', text: 'Swing it with the mouse: 3D flame next to 2D' },
	{ id: 'campfire', source: 'fogueira', title: 'Campfire', text: 'A night clearing with embers and smoke' },
	{ id: 'fireball', source: 'bola_de_fogo', title: 'Fireball', text: 'Throw it: it explodes, pushes and sets fire' },
	{ id: 'explosion', source: 'explosao', title: 'Explosion', text: 'Chain reaction, also in slow motion' },
	{ id: 'objects', source: 'objetos', title: 'Burning objects', text: 'Light a tree, hay, a cart or a crate with a click' },
	{ id: 'house', source: 'casa', title: 'The house', text: 'From door to roof, until only the frame stands' },
	{ id: 'flamethrower', source: 'lanca_chamas', title: 'Flamethrower', text: 'The stream hits, wraps around and ignites' },
	{ id: 'hundred', source: 'cem_tochas', title: 'Hundred torches', text: 'Performance test: 3D up close, 2D far away' },
] as const;

export type SceneId = (typeof SCENES)[number]['id'];
