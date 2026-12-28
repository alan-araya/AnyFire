// Where the models, sounds and pictures come from.
import { LoadingManager, type Mesh, type Object3D, SRGBColorSpace, type Texture, TextureLoader } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/** Loads each file once, whoever asks for it and however many times. */
export class Assets {
	/** Folder with `models`, `sounds` and `pictures`, ending in a slash. */
	base: string;
	readonly manager = new LoadingManager();
	private readonly models = new Map<string, Promise<Object3D>>();
	private readonly pictures = new Map<string, Texture>();

	constructor(base: string) {
		this.base = base.endsWith('/') ? base : base + '/';
	}

	/** URLs and paths that start with `/`, `./` or `../` stay as they are; anything else is inside `base`. */
	url(path: string): string {
		return /^([a-z][\w+.-]*:|\.{0,2}\/)/i.test(path) ? path : this.base + path;
	}

	/** A copy of a model. The copies share geometry and textures. */
	async model(path: string): Promise<Object3D> {
		const url = this.url(path);
		let wait = this.models.get(url);
		if (!wait) {
			wait = new GLTFLoader(this.manager).loadAsync(url).then((g) => {
				g.scene.traverse((o) => {
					const m = o as Mesh;
					if (!m.isMesh) return;
					m.castShadow = m.receiveShadow = true;
					// a flame close to an object: its shadow starts right at its foot only with the front faces
					for (const x of Array.isArray(m.material) ? m.material : [m.material]) x.shadowSide = x.side;
				});
				return g.scene;
			});
			this.models.set(url, wait);
			wait.catch(() => this.models.delete(url));
		}
		return (await wait).clone(true);
	}

	/** `flip`: the first row of the file is the top (v = 1), as three.js expects. */
	picture(path: string, colour = false, flip = true): Texture {
		const url = this.url(path);
		let t = this.pictures.get(url);
		if (!t) {
			t = new TextureLoader(this.manager).load(url);
			if (colour) t.colorSpace = SRGBColorSpace;
			t.flipY = flip;
			this.pictures.set(url, t);
		}
		return t;
	}
}
