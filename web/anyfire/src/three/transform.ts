import { type Matrix4, Vector3 } from 'three';

/** A basis (its three columns) and an origin: what Godot calls Transform3D. */
export class Transform {
	readonly x = new Vector3(1, 0, 0);
	readonly y = new Vector3(0, 1, 0);
	readonly z = new Vector3(0, 0, 1);
	readonly o = new Vector3();

	copy(t: Transform): this {
		this.x.copy(t.x);
		this.y.copy(t.y);
		this.z.copy(t.z);
		this.o.copy(t.o);
		return this;
	}

	identity(): this {
		this.x.set(1, 0, 0);
		this.y.set(0, 1, 0);
		this.z.set(0, 0, 1);
		this.o.set(0, 0, 0);
		return this;
	}

	/** The rotation of a matrix, without its scale, and where it is. */
	rotationOf(m: Matrix4): this {
		const e = m.elements;
		const { x, y, z } = this;
		x.set(e[0]!, e[1]!, e[2]!).normalize();
		y.set(e[4]!, e[5]!, e[6]!);
		y.addScaledVector(x, -x.dot(y)).normalize();
		z.set(e[8]!, e[9]!, e[10]!);
		const a = -x.dot(z);
		const b = -y.dot(z);
		z.addScaledVector(x, a).addScaledVector(y, b).normalize();
		this.o.set(e[12]!, e[13]!, e[14]!);
		return this;
	}

	from(m: Matrix4): this {
		const e = m.elements;
		this.x.set(e[0]!, e[1]!, e[2]!);
		this.y.set(e[4]!, e[5]!, e[6]!);
		this.z.set(e[8]!, e[9]!, e[10]!);
		this.o.set(e[12]!, e[13]!, e[14]!);
		return this;
	}

	toMatrix(m: Matrix4): Matrix4 {
		const { x, y, z, o } = this;
		return m.set(x.x, y.x, z.x, o.x, x.y, y.y, z.y, o.y, x.z, y.z, z.z, o.z, 0, 0, 0, 1);
	}

	/** Takes a point from inside to outside. */
	point(v: Vector3, out: Vector3): Vector3 {
		return this.turn(v, out).add(this.o);
	}

	/** The same for a direction. */
	turn(v: Vector3, out: Vector3): Vector3 {
		const { x, y, z } = this;
		const a = v.x;
		const b = v.y;
		const c = v.z;
		return out.set(x.x * a + y.x * b + z.x * c, x.y * a + y.y * b + z.y * c, x.z * a + y.z * b + z.z * c);
	}

	/** A direction from outside to inside (only for a rotation). */
	back(v: Vector3, out: Vector3): Vector3 {
		return out.set(this.x.dot(v), this.y.dot(v), this.z.dot(v));
	}

	/** Multiplies each column: a unit box becomes one of this size. */
	stretch(size: Vector3): this {
		this.x.multiplyScalar(size.x);
		this.y.multiplyScalar(size.y);
		this.z.multiplyScalar(size.z);
		return this;
	}

	/** this = a · b (first b, then a). */
	multiply(a: Transform, b: Transform): this {
		a.turn(b.x, tx);
		a.turn(b.y, ty);
		a.turn(b.z, tz);
		a.point(b.o, to);
		this.x.copy(tx);
		this.y.copy(ty);
		this.z.copy(tz);
		this.o.copy(to);
		return this;
	}

	/** this = the inverse of a, whatever its scale. */
	invert(a: Transform): this {
		// rows of the inverse: cross products of the columns over the determinant
		tx.crossVectors(a.y, a.z);
		ty.crossVectors(a.z, a.x);
		tz.crossVectors(a.x, a.y);
		const det = a.x.dot(tx);
		tx.divideScalar(det);
		ty.divideScalar(det);
		tz.divideScalar(det);
		to.copy(a.o);
		this.x.set(tx.x, ty.x, tz.x);
		this.y.set(tx.y, ty.y, tz.y);
		this.z.set(tx.z, ty.z, tz.z);
		this.o.set(-tx.dot(to), -ty.dot(to), -tz.dot(to));
		return this;
	}

	sameTurn(t: Transform): boolean {
		return this.x.distanceToSquared(t.x) + this.y.distanceToSquared(t.y) + this.z.distanceToSquared(t.z) < 1e-10;
	}

	/** Writes it as three rows (x y z origin), the way the kernels read it. */
	rows(out: Float32Array, at: number): void {
		const { x, y, z, o } = this;
		out[at] = x.x; out[at + 1] = y.x; out[at + 2] = z.x; out[at + 3] = o.x;
		out[at + 4] = x.y; out[at + 5] = y.y; out[at + 6] = z.y; out[at + 7] = o.y;
		out[at + 8] = x.z; out[at + 9] = y.z; out[at + 10] = z.z; out[at + 11] = o.z;
	}
}

const tx = new Vector3();
const ty = new Vector3();
const tz = new Vector3();
const to = new Vector3();
