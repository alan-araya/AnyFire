// What fire does to a surface: scorched, then black and cracked, with embers in the cracks, and
// holes where nothing is left. Used by anyfire_burnable.gdshaderinc.
//
// Plain functions: no Godot built-ins in here. The three.js version of AnyFire converts this very
// file to WGSL (web/tools/generate.mjs).

// how much of the surface disappears when it is consumed (1: leaves, straw, cloth)
uniform float vanish : hint_range(0.0, 1.0) = 0.0;
uniform float ember_glow = 2.6;
// seconds, set while it burns. Not TIME: with TIME and discard together Godot redraws every shadow
// the object casts on every frame.
uniform float clock = 0.0;

// (a different factor per axis: with one for all, the two sides of an edge would mirror each other)
float hash(vec3 p) {
	p = fract(p * vec3(0.3183099, 0.3678794, 0.4342945) + vec3(0.1, 0.23, 0.37));
	p *= 17.0;
	return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float vnoise(vec3 x) {
	vec3 i = floor(x);
	vec3 f = fract(x);
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
		mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}

// distance to the border between char cells (cellular noise)
float cracks(vec3 p) {
	vec3 i = floor(p);
	vec3 f = fract(p);
	float d1 = 8.0;
	float d2 = 8.0;
	for (int z = -1; z <= 1; z++)
	for (int y = -1; y <= 1; y++)
	for (int x = -1; x <= 1; x++) {
		vec3 o = vec3(float(x), float(y), float(z));
		vec3 h = vec3(hash(i + o), hash(i + o + 19.1), hash(i + o + 47.7));
		vec3 r = o + h - f;
		float d = dot(r, r);
		if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
	}
	return sqrt(d2) - sqrt(d1);
}

float char_grain(vec3 at) {
	return vnoise(at * 1.3) * 0.65 + vnoise(at * 3.9) * 0.35;
}

// How far inside a hole a point is. Above 0 there is nothing left there: discard it.
// field: the burn field at that point. at: the point, in char cells.
float char_hole(vec4 field, vec3 at) {
	if (vanish <= 0.0) return -1.0;
	float hole = field.b * (1.0 + 0.35 * vanish) - char_grain(at) * 0.55 - 0.18;
	return field.b > 0.05 ? hole : min(hole, 0.0);
}

// The constants, in the colour space of what they are mixed with.
vec3 char_tone(vec3 c, bool srgb) {
	return srgb ? 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055 : c;
}

// The surface after the fire. base: its colour and roughness. srgb: the colour is in sRGB.
// Gives colour and roughness, then the glow (linear) and the metal that is left.
mat4 char_look(vec4 field, vec3 at, vec4 base, float metal, bool srgb) {
	vec3 color = base.rgb;
	float rough = base.a;
	vec3 glow = vec3(0.0);
	float n = char_grain(at);
	// scorched first, then black
	float scorch = smoothstep(0.35, 1.0, field.r + (n - 0.5) * 0.5) * 0.75;
	float black = smoothstep(0.04, 0.3, field.b + field.g * 0.12 + (n - 0.5) * 0.16);
	// the rim of a hole glows
	if (vanish > 0.0) glow += vec3(1.0, 0.24, 0.03) * smoothstep(-0.09, 0.0, char_hole(field, at)) * field.g * ember_glow * 0.8;
	color = mix(color, color * char_tone(vec3(0.32, 0.2, 0.12), srgb), scorch);
	if (black > 0.01) {
		float e = cracks(at);
		// some cracks are wide open, most are dark
		float open = smoothstep(0.38, 0.8, vnoise(at * 0.42 + 7.3));
		float line = (1.0 - smoothstep(0.01, 0.05 + 0.13 * open, e)) * (0.12 + open);
		vec3 coal = vec3(0.022, 0.02, 0.019) * (0.6 + smoothstep(0.0, 0.5, e));
		float ash = smoothstep(0.75, 1.0, field.b) * smoothstep(0.3, 0.8, n) * 0.6;
		coal = mix(coal, vec3(0.3, 0.29, 0.28), ash);
		color = mix(color, char_tone(coal, srgb), black);
		rough = mix(rough, 0.96, black);
		metal *= 1.0 - black;
		// embers breathe in the cracks while it burns and for a while after
		float pulse = 0.55 + 0.45 * vnoise(at * 0.8 + vec3(0.0, clock * 0.7, clock * 0.4));
		float hot = clamp(max(field.g, (field.r - 0.35) * 0.7 * step(0.6, field.b)), 0.0, 1.0);
		glow += vec3(1.0, 0.2, 0.025) * (line * 1.2 + 0.05) * hot * pulse * black * ember_glow * (1.0 - ash * 0.7);
	}
	return mat4(vec4(color, rough), vec4(glow, metal), vec4(0.0), vec4(0.0));
}
