// Shapes of the data shared by the nodes.
import type { Object3D } from 'three';
import type { Vec3 } from '../generated/profiles.js';

/** The name of a built-in sound, a URL, or several to choose from each time. */
export type SoundSource = string | string[] | null;

/** The name of a built-in prefab, or a function that makes something else. */
export type PrefabSource = string | (() => Object3D) | null;

/** A node of a prefab or of an example scene, as the Godot exporter writes it (shared/*.json). */
export interface NodeData {
	name: string;
	type?: string;
	/** A model of the addon or of the examples. */
	model?: string;
	/** Another prefab. */
	prefab?: string;
	/** One of the burning objects of the examples. */
	object?: string;
	position?: Vec3;
	quaternion?: [number, number, number, number];
	scale?: Vec3;
	/** Mirrored or skewed nodes: the three columns instead of rotation and scale. */
	basis?: [Vec3, Vec3, Vec3];
	props?: Record<string, unknown>;
	meta?: Record<string, unknown>;
	children?: NodeData[];
}
