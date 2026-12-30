// Perfis em .tres, para o tools/profiles.mjs: `write` faz os textos, `read` confere os que voltaram do Godot.
import { AnyFireProfile, PROFILE_FIELDS, profileNames } from 'anyfire';

const all: Record<string, AnyFireProfile> = Object.fromEntries(profileNames.map((n) => [n, new AnyFireProfile(n)]));
// um com tudo mudado, para passar por cada tipo de campo
all['inventado'] = new AnyFireProfile('torch', {
	palette: 'gradient', gradient: { offsets: [0, 0.25, 0.7, 1], colors: [[0, 0, 0, 0], [0.4, 0.05, 0.6], [0.1, 0.8, 0.9], [1, 1, 1]] }, shape: 'jet', velocity: [0, -1.25, -7.5], turnsWithNode: true, detail: 88,
	smokeColor: [0.123, 0.456, 0.789], buoyancy: -0.0375, lightCount: 3,
});

Object.assign(window, {
	write: () => Object.fromEntries(Object.entries(all).map(([n, p]) => [n, p.toTres()])),
	read(texts: Record<string, string>) {
		const wrong: string[] = [];
		for (const [n, text] of Object.entries(texts)) {
			const [a, b] = [all[n]!.data(), AnyFireProfile.parse(text).data()];
			const flat = (x: unknown): unknown[] => (Array.isArray(x) ? x.flatMap(flat) : x !== null && typeof x === 'object' ? Object.values(x).flatMap(flat) : [x]);
			for (const k of Object.keys(PROFILE_FIELDS) as (keyof typeof a)[]) {
				const [x, y] = [flat(a[k]), flat(b[k])];
				if (x.length !== y.length || x.some((v, i) => (typeof v === 'number' ? Math.abs(v - (y[i] as number)) > 1e-5 * Math.max(Math.abs(v), 1) : v !== y[i]))) wrong.push(`${n}.${k}: ${JSON.stringify(a[k])} voltou ${JSON.stringify(b[k])}`);
			}
			// o JSON também vai e volta
			if (JSON.stringify(AnyFireProfile.parse(JSON.stringify(all[n])).data()) !== JSON.stringify(a)) wrong.push(`${n}: o JSON não volta igual`);
		}
		return wrong;
	},
});
