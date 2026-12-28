import { Object3D, Vector3 } from 'three';
import { ANY_FIRE_WIND_DEFAULTS, type AnyFireWindProps } from '../generated/nodes.js';
import { copyProps, type Joined, register, visible } from './registry.js';
import type { AnyFireServer } from './server.js';

const dir = new Vector3();
const place = new Vector3();
const side = new Vector3();
const UP = new Vector3(0, 1, 0);

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export interface AnyFireWind extends AnyFireWindProps {}

/** Wind for the fires: blows towards -Z of this node, with gusts. Several of them add up. */
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export class AnyFireWind extends Object3D implements Joined {
	/** @internal */
	_server: AnyFireServer | null = null;

	constructor(options: Partial<AnyFireWindProps> = {}) {
		super();
		Object.assign(this, ANY_FIRE_WIND_DEFAULTS, options);
		this.name = 'AnyFireWind';
		register(this);
	}

	/** @internal */
	_enter(server: AnyFireServer): void {
		this._server = server;
		server._join(this);
	}

	/** @internal */
	_leave(): void {
		this._server?._part(this);
		this._server = null;
	}

	/** Adds its wind at a point to `out`. `time`: seconds of simulation. */
	windAt(point: Vector3, time: number, out: Vector3): Vector3 {
		if (!visible(this)) return out;
		const { matrixWorld: m } = this;
		place.setFromMatrixPosition(m);
		let fall = 1;
		if (this.radius > 0) {
			const t = Math.min(Math.max((point.distanceTo(place) / this.radius - 0.5) / 0.5, 0), 1);
			fall = 1 - t * t * (3 - 2 * t);
		}
		dir.setFromMatrixColumn(m, 2).normalize().negate();
		// gusts travel with the wind: far fires feel them later
		const t = time * this.gustSpeed * Math.PI * 2 - point.dot(dir) * 0.35;
		const g = 0.5 * Math.sin(t) + 0.3 * Math.sin(t * 2.17 + 1.3) + 0.2 * Math.sin(t * 4.31 + 4.1);
		side.crossVectors(dir, UP).multiplyScalar(0.3 * Math.sin(t * 0.73 + 2) * this.gusts);
		return out.addScaledVector(dir, Math.max(0, 1 + g * this.gusts) * this.strength * fall).addScaledVector(side, this.strength * fall);
	}

	override copy(source: this, recursive?: boolean): this {
		super.copy(source, recursive);
		copyProps(this, source, ANY_FIRE_WIND_DEFAULTS);
		return this;
	}
}
