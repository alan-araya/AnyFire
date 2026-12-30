// Where each bit of dirt and broken piece of an explosion is. Used by anyfire_blast_debris.gdshader.
//
// Plain functions: no Godot built-ins in here. The three.js version of AnyFire converts this very
// file to WGSL (web/tools/generate.mjs).
#include "res://addons/anyfire/shaders/anyfire_blast.gdshaderinc"

uniform sampler2D ramp : filter_linear, repeat_disable;
uniform float t_max = 2.2;
uniform vec3 color : source_color = vec3(0.13, 0.11, 0.09);
uniform float stay = 6.0;      // s on the ground before they are gone

// shape, normal: a vertex of its mesh. eye, ahead: place and direction of the camera. pixel: height
// of a pixel one metre away.
// Gives the vertex in the world and the temperature; its normal; its colour.
mat4 blast_piece(uint n, bool big, vec3 shape, vec3 normal, vec3 eye, vec3 ahead, float pixel) {
	uint id = n + 5000u;
	float a = rnd(id, 1u);
	float b = rnd(id, 2u);
	float c = rnd(id, 3u);
	vec3 way = normalize(way_out(rnd(id, 4u), rnd(id, 5u)) + vec3(0.0, 0.25 * (1.0 - open), 0.0));
	float size = big ? mix(0.035, 0.12, a * a) : mix(0.008, 0.042, a * a);
	float speed = big ? mix(5.0, 17.0, b) : mix(5.0, 32.0, b * b);
	float drag = big ? mix(0.12, 0.35, c) : mix(0.7, 2.6, c);
	float t = age - rnd(id, 6u) * 0.02;
	vec3 v;
	float rest;
	vec3 p = thrown(way * 0.35, way * speed, drag, 9.8, wind * 0.1, 0.3, ground + size * 0.4, max(t, 0.0), v, rest);
	vec3 axis = normalize(vec3(rnd(id, 7u), rnd(id, 8u), rnd(id, 9u)) - 0.499);
	mat3 turn = turned(axis, rnd(id, 10u) * TAU + mix(4.0, 26.0, rnd(id, 11u)) * (t - rest));
	float gone = smoothstep(stay - 1.2, stay, age + rnd(id, 12u) * 1.5);
	float s = t > 0.0 ? size * (1.0 - gone) * pow(scale, 0.7) : 0.0;
	// far away, what would be thinner than a pixel is left out, by lot: the rest does not blink
	float least = max(dot(centre + p * scale - eye, ahead), 0.01) * 1.2 * pixel;
	if (s < least) s = rnd(id, 13u) < s / least ? least : 0.0;
	// one in three leaves the fire red hot
	float warm = rnd(id, 15u);
	float T = warm < 0.33 ? 0.85 * exp(-t / mix(0.5, 1.8, warm * 3.0)) : 0.0;
	return mat4(vec4(centre + p * scale + turn * shape * s, T), vec4(turn * normal, 0.0), vec4(color * mix(0.45, 1.5, rnd(id, 14u)), 0.0), vec4(0.0));
}

vec3 blast_piece_glow(float T) {
	return textureLod(ramp, vec2(T / t_max, 0.5), 0.0).rgb * smoothstep(0.25, 0.5, T) * 3.0;
}
