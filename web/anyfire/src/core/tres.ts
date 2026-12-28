// Godot keeps a profile in a .tres, a text file. This reads and writes the few things such a file
// has, so a fire made in the browser opens in Godot and the other way round.
import { PROFILE_FIELDS, type FieldInfo, type GradientData } from '../generated/profiles.js';

const SCRIPT = 'res://addons/anyfire/src/anyfire_profile.gd';

const decimal = (x: number) => { const s = String(+x.toPrecision(7)); return /[.e]/.test(s) ? s : s + '.0'; };
const color = (c: readonly number[]) => [c[0]!, c[1]!, c[2]!, c[3] ?? 1].map((x) => +x.toPrecision(7)).join(', ');

function show(info: FieldInfo, v: unknown): string {
	switch (info.type) {
		case 'enum': return String(info.options!.indexOf(v as string));
		case 'float': return decimal(v as number);
		case 'vec2': return `Vector2(${(v as number[]).map(decimal).join(', ')})`;
		case 'vec3': return `Vector3(${(v as number[]).map(decimal).join(', ')})`;
		case 'color': return `Color(${color(v as number[])})`;
		default: return String(v);
	}
}

/** `fields`: what differs from the defaults, by the names Godot uses. */
export function writeTres(fields: Record<string, unknown>): string {
	const gradient = fields['gradient'] as GradientData | null | undefined;
	const lines = [`[gd_resource type="Resource" script_class="AnyFireProfile" load_steps=${gradient ? 3 : 2} format=3]`, '', `[ext_resource type="Script" path="${SCRIPT}" id="1"]`, ''];
	if (gradient) {
		lines.push('[sub_resource type="Gradient" id="2"]', `offsets = PackedFloat32Array(${gradient.offsets.map((x) => +x.toPrecision(7)).join(', ')})`,
			`colors = PackedColorArray(${gradient.colors.map(color).join(', ')})`, '');
	}
	lines.push('[resource]', 'script = ExtResource("1")');
	for (const info of Object.values(PROFILE_FIELDS)) {
		const v = fields[info.godot];
		if (v === undefined || v === null) continue;
		lines.push(`${info.godot} = ${info.type === 'gradient' ? 'SubResource("2")' : show(info, v)}`);
	}
	return lines.join('\n') + '\n';
}

/** The fields of a profile saved by Godot, by the names Godot uses. */
export function readTres(text: string): Record<string, unknown> {
	const kinds = new Map(Object.values(PROFILE_FIELDS).map((i) => [i.godot, i]));
	const numbers = (s: string) => [...s.matchAll(/-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi)].map((m) => Number(m[0]));
	const gradients = new Map<string, GradientData>();
	const out: Record<string, unknown> = {};
	for (const [, head, body] of text.replace(/\r/g, '').matchAll(/^\[([^\]]+)\]\n([\s\S]*?)(?=^\[|$(?![\s\S]))/gm)) {
		const lines = new Map([...body!.matchAll(/^(\w+) = (.*(?:\n(?!\w+ = |\n).*)*)$/gm)].map((m) => [m[1]!, m[2]!]));
		// what comes inside the brackets of Vector3(...), and not the 3 of its name
		const list = (s = '') => numbers(s.slice(s.indexOf('(') + 1));
		if (/^sub_resource type="Gradient"/.test(head!)) {
			const flat = list(lines.get('colors'));
			gradients.set(head!.match(/id="([^"]+)"/)![1]!, {
				// (Godot leaves out the points of a new gradient: black to white)
				offsets: lines.has('offsets') ? list(lines.get('offsets')) : [0, 1],
				colors: lines.has('colors') ? Array.from({ length: flat.length / 4 }, (_, i) => flat.slice(i * 4, i * 4 + (flat[i * 4 + 3] === 1 ? 3 : 4))) : [[0, 0, 0], [1, 1, 1]],
			});
		}
		if (head !== 'resource') continue;
		for (const [k, v] of lines) {
			const info = kinds.get(k);
			if (!info) continue;
			if (info.type === 'bool') out[k] = v === 'true';
			else if (info.type === 'enum') out[k] = info.options![Number(v)];
			else if (info.type === 'int' || info.type === 'float') out[k] = Number(v);
			else if (info.type === 'gradient') out[k] = gradients.get(v.match(/"([^"]+)"/)?.[1] ?? '') ?? null;
			else out[k] = list(v).slice(0, info.type === 'vec2' ? 2 : 3);
		}
	}
	return out;
}
