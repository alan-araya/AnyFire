// A flame drawn from noise, for where nothing can be simulated: noise climbs through the silhouette
// of a flame and eats its edges, with the same colour ramp as the real thing. Used by
// anyfire_fallback.gdshader.
//
// Plain functions: no Godot built-ins in here. The three.js version of AnyFire converts this very
// file to WGSL and to the GLSL of WebGL 2 (web/tools/generate.mjs).

uniform sampler2D ramp : filter_linear, repeat_disable;
uniform float t_max = 2.2;
uniform float brightness = 2.2;
uniform float hold_hue = 0.18;
uniform vec3 smoke_color : source_color = vec3(0.16);
uniform vec3 ambient = vec3(0.3);
uniform float peak = 1.15;               // temperature of the core
uniform float smoky = 0.0;               // 1: only smoke, no flame
uniform vec3 reaction = vec3(0.1, 0.52, 1.0);
uniform float gas = 0.0;                 // 1: a clean gas flame, a thin veil bright at its edges
uniform vec2 size = vec2(0.4, 1.0);      // half width and length of one flame (m)
uniform float below = 0.04;              // share of the length behind the emitter
uniform float foot = 0.5;                // widest half width of the flame, share of the quad
uniform float head = 0.16;               // how far along it is widest: the round end of the flame
uniform float opening = 0.0;             // 1: a jet, wider and wider; 0: a tongue that closes
uniform float pace = 1.0;                // lengths climbed per second
uniform float strength = 1.0;
uniform float clock = 0.0;
uniform vec3 axis = vec3(0.0, 1.0, 0.0); // where the flame points (world)
uniform bool uneven = false;             // each flame has its own strength
uniform float varied = 0.0;              // 1: some flames are much taller than others

// A corner of the quad of a flame (world). p: -1..1 across, 0..1 along. at: where the flame stands.
// dice: its luck, 0..1. share: its own strength. camera, camera_right: place of the camera and its right.
vec3 noise_flame_corner(vec2 p, vec3 at, float dice, float share, vec3 camera, vec3 camera_right) {
	vec3 eye = normalize(camera - at);
	vec3 right = cross(axis, eye);
	float len = length(right);
	right = len > 1e-3 ? right / len : camera_right;
	// seen end on the quad would become a line: lean it back towards the camera
	float steep = smoothstep(0.35, 0.95, abs(dot(eye, axis)));
	vec3 along = normalize(mix(axis, normalize(cross(eye, right)), steep * 0.75));
	vec2 grown = size * (uneven ? smoothstep(0.0, 0.1, share) * (0.35 + 0.65 * share) * (0.75 + 0.5 * dice) : 1.0);
	grown *= mix(1.0, 0.45 + fract(dice * 7.31), varied);
	return at + right * p.x * grown.x + along * (p.y - below) * grown.y;
}

float flame_step(float a, float b, float x) {
	float t = clamp((x - a) / (b - a), 0.0, 1.0);
	return t * t * (3.0 - 2.0 * t);
}

float flame_hash(vec2 q) {
	q = fract(q * vec2(123.34, 456.21));
	q += dot(q, q + 45.32);
	return fract(q.x * q.y);
}

float flame_noise(vec2 q) {
	vec2 i = floor(q);
	vec2 f = fract(q);
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(flame_hash(i), flame_hash(i + vec2(1.0, 0.0)), f.x), mix(flame_hash(i + vec2(0.0, 1.0)), flame_hash(i + vec2(1.0, 1.0)), f.x), f.y);
}

float flame_fbm(vec2 q) {
	return flame_noise(q) * 0.55 + flame_noise(q * 2.03 + 3.7) * 0.29 + flame_noise(q * 4.1 + 9.1) * 0.16;
}

// Colour (linear) and opacity at a point of that quad.
vec4 noise_flame(vec2 p, float dice) {
	float t = clock * pace + dice * 61.0;
	float y = p.y;
	// a slow bend that climbs with the gas
	float bend = (flame_fbm(vec2(dice * 9.0, y * 1.5 - t * 0.8)) - 0.5) * mix(1.7, 0.5, opening) * y;
	float back = 1.0 - min(y / head, 1.0);
	float close = y < head ? sqrt(1.0 - back * back) : pow(max(1.0 - (y - head) / (1.0 - head), 0.0), 0.75);
	float w = mix(foot * close, mix(foot, 0.8, y), opening) + 0.01;
	float x = (p.x - bend) / w;
	vec2 q = vec2((p.x - bend) * mix(1.5, 1.2, opening) / max(foot, 0.2), y * mix(2.4, 4.2, opening) - t * 1.5);
	float warp = flame_fbm(q * 1.6 + 5.0);
	float n = flame_fbm(q + warp * 0.9);
	// the noise eats little of the foot and most of the tip, which tears into tongues
	float eaten = (1.0 - n) * mix(0.35 + 2.0 * y, 0.5 + 1.1 * y * y, opening);
	float body = 1.0 - x * x - eaten;
	float deep = flame_step(0.0, 0.8, body);
	float heat = peak * (0.38 + 0.5 * deep) * (0.72 + 0.62 * mix(n, warp, 0.5)) * mix(1.06, 0.74, y);
	float dense = flame_step(0.0, mix(0.1, 0.02, opening), y);
	body *= flame_step(1.0, 0.82, abs(p.x)) * flame_step(1.0, 0.86, p.y);
	heat *= mix(0.55, 1.0, min(strength, 1.0)) * (1.0 - smoky);
	float edge = 1.0 - flame_step(0.1, 0.75, body);
	float cover = flame_step(0.0, mix(0.42, 0.6, smoky), body) * dense * flame_step(0.0, 0.35, strength);
	float glow = flame_step(0.1, 0.5, heat);
	vec3 fire = textureLod(ramp, vec2(heat / t_max, 0.5), 0.0).rgb * brightness * 0.72;
	fire /= 1.0 + max(max(fire.r, fire.g), fire.b) * hold_hue;
	fire = mix(mix(smoke_color * ambient, fire, glow), reaction * (0.45 + 0.9 * edge), gas);
	return vec4(fire, cover * mix(mix(mix(0.55, 0.7, smoky), 0.92, glow), 0.4 + 0.45 * edge, gas));
}
