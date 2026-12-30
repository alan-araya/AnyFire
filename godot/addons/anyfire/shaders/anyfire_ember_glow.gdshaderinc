// How much each point of a coal glows: noise that breathes, or a soft halo around a point. Used by
// anyfire_embers.gdshader.
//
// Plain functions: no Godot built-ins in here. The three.js version of AnyFire converts this very
// file to WGSL (web/tools/generate.mjs).

uniform float energy = 4.0;
uniform float strength : hint_range(0.0, 1.0) = 1.0;
uniform float noise_size = 0.05;      // m
uniform float noise_amount : hint_range(0.0, 1.0) = 1.0;
uniform float coverage : hint_range(0.0, 1.0) = 0.5;
uniform float speed = 0.5;
uniform vec3 centre = vec3(0.0);      // world
uniform float falloff = 0.0;          // m; 0: everywhere

float hash(vec3 p) {
	p = fract(p * 0.3183099 + 0.1);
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

// at: the point (world). time: seconds.
float ember_glow(vec3 at, float time) {
	vec3 p = at / noise_size;
	float t = time * speed;
	float n = vnoise(p + vec3(0.0, t * 0.6, 0.0)) * 0.6 + vnoise(p * 2.6 - vec3(t, 0.0, t * 0.5)) * 0.4;
	float hot = mix(1.0, smoothstep(1.0 - coverage - 0.25, 1.0 - coverage + 0.3, n), noise_amount);
	if (falloff > 0.0) hot *= exp(-distance(at, centre) / falloff);
	return hot * energy * strength;
}
