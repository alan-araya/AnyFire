// The burn mark of an explosion. Used by anyfire_scorch.gdshader.
//
// Plain functions: no Godot built-ins in here. The three.js version of AnyFire converts this very
// file to WGSL (web/tools/generate.mjs).

uniform sampler2D mark : filter_linear_mipmap, repeat_disable;     // r soot, g what still glows
uniform float opacity : hint_range(0.0, 1.0) = 1.0;
uniform float heat = 0.0;          // temperature of the embers, 0..1
uniform float glow = 5.0;
uniform sampler2D ramp : filter_linear, repeat_disable;
uniform float t_max = 2.2;

// p: a point of the ground, in the box (-0.5..0.5). level: how much it faces the way of the box
// (cosine). texels: how many of the picture a pixel covers.
// Gives the light of the embers and how much the ground is hidden.
vec4 scorch_look(vec3 p, float level, float texels) {
	vec3 edge = 0.5 - abs(p);
	float inside = smoothstep(0.0, 0.18, edge.y) * step(0.0, min(edge.x, edge.z));
	// not on walls, nor on the sides of things
	inside *= smoothstep(0.25, 0.65, abs(level));
	float lod = log2(max(texels, 1e-4)) + 0.7;
	vec2 burnt = textureLod(mark, p.xz + 0.5, max(lod, 0.0)).rg * inside * opacity;
	vec3 c = vec3(0.0);
	if (heat > 0.01) c = textureLod(ramp, vec2(heat * mix(0.7, 1.0, burnt.g) / t_max, 0.5), 0.0).rgb * glow * burnt.g * burnt.g * smoothstep(0.0, 0.3, heat);
	return vec4(c, burnt.r * 0.94);
}
