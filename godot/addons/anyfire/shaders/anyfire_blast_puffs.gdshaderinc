// The puffs of an explosion: the dust that runs along the ground, the spray of dirt of the first
// instant, the tails of the burning pieces, the flash and, where nothing is simulated, the fireball
// itself. Used by anyfire_blast_puffs.gdshader.
//
// Every puff is a picture of a small cloud (props/puffs.png) that keeps how light gets into it from
// each side instead of a colour, so the sun and the fire light it on the right side.
//
// Plain functions: no Godot built-ins in here. The three.js version of AnyFire converts this very
// file to WGSL (web/tools/generate.mjs).
#include "res://addons/anyfire/shaders/anyfire_blast.gdshaderinc"

const uint DUST = 0u;
const uint SPRAY = 1u;
const uint TAILS = 2u;
const uint FLASH = 3u;
const uint BALL = 4u;
const uint FAN = 6u;             // trails of dirt that leave more or less together

uniform sampler2D ramp : filter_linear, repeat_disable;
uniform float t_max = 2.2;
uniform float glow = 2.6;
uniform vec3 dust_color = vec3(0.25, 0.2, 0.15);      // linear
uniform vec3 smoke_color = vec3(0.05);                // linear
uniform vec3 ambient = vec3(0.05);
uniform int spray_puffs = 3;     // puffs in each trail of dirt
uniform int tail_puffs = 44;     // puffs in the tail of each burning piece
uniform float ball_radius = 1.0;

// one burning piece
vec3 chunk(uint j, float t, out vec3 v, out float rest) {
	uint n = j + 900u;
	vec3 way = way_out(rnd(n, 1u), mix(0.22, 0.9, rnd(n, 2u)));
	float quick = rnd(n, 3u);
	return thrown(way * 0.4, way * mix(8.5, 18.0, quick), mix(0.18, 0.45, rnd(n, 4u)), 9.8, wind * 0.1, 0.22, ground + 0.05, t, v, rest);
}

// What a puff is like right now. n: its number. kind: one of the above. lump: for the fireball, where
// that lump is, and its number.
// part 0: place (at size 1) and half its width (0: it is not there) · how it is stretched, and its
// height for its width · colour and opacity · temperature, brightness, how much is eaten away and
// softness (m).
// part 1: how gradual its outline is, how flat its light, whether the picture is turned over, blur ·
// how it is rolled, how much it fades towards the rim, strength of the flash, number of the picture.
mat4 blast_puff(uint n, uint kind, vec4 lump, int part) {
	uint id = n + 20000u + kind * 7000u;
	vec3 p = vec3(0.0);
	float wide = 0.0;
	float squash = 1.0;
	vec3 along = vec3(0.0);
	float roll = rnd(id, 1u) * TAU;
	vec4 tone = vec4(dust_color, 0.0);
	vec4 burn = vec4(0.0, 0.0, 0.0, 0.3);
	vec4 cut = vec4(0.45, 0.0, rnd(id, 21u) < 0.5 ? -1.0 : 1.0, 0.0);
	float flash = 0.0;
	float rim = 0.0;

	if (kind == DUST) {
		// a ring that runs along the ground, stops and hangs there
		float life = mix(1.6, 4.4, rnd(id, 2u));
		float t = age - 0.03;
		if (t > 0.0 && t < life && open < 0.99) {
			float inner = step(rnd(id, 3u), 0.3);
			float a = (float(n) + rnd(id, 4u)) * 2.39996;
			float far = pow(rnd(id, 5u), 1.4);
			float reach = mix(mix(2.6, 5.9, far), mix(0.5, 2.8, far), inner);
			float drag = mix(2.8, 5.0, rnd(id, 6u));
			float gone = 1.0 - exp(-drag * t);
			float u = t / life;
			wide = mix(0.3, mix(0.8, 1.9, rnd(id, 7u)), 1.0 - exp(-t * 2.2)) + t * 0.22;
			squash = mix(0.42, 0.7, rnd(id, 11u));
			p = vec3(cos(a), 0.0, sin(a)) * (0.5 + reach * gone);
			p.y = ground + wide * squash * 0.6 + mix(0.02, 0.35, rnd(id, 8u)) * t * (0.4 + inner);
			p += wind * (t - (1.0 - exp(-1.2 * t)) / 1.2);
			roll = (rnd(id, 9u) - 0.5) * (0.7 + t * 0.3);
			tone = vec4(dust_color * mix(0.8, 1.15, rnd(id, 10u)), mix(0.55, 0.3, far * (1.0 - inner)) * smoothstep(0.0, 0.1, t) * pow(1.0 - u, 1.4) * (1.0 - open));
			burn.z = mix(0.0, 0.25, u);
			burn.w = 0.7 * scale;
			cut.xy = vec2(0.95, 0.5);
			cut.w = 1.4;
			rim = 1.0;
		}
	} else if (kind == SPRAY) {
		// trails of dirt in fans, out before the fire: thick where they start, sharp where they end
		uint j = n / uint(spray_puffs) + 300u;
		uint f = j / FAN + 5000u;
		float k = float(n % uint(spray_puffs)) / float(max(spray_puffs - 1, 1));
		float life = mix(0.28, 0.85, rnd(j, 1u)) * mix(1.25, 0.8, k);
		if (age > 0.0 && age < life) {
			vec3 way = way_out(rnd(f, 2u), pow(rnd(f, 3u), 1.3) * 0.92);
			way += (vec3(rnd(j, 2u), rnd(j, 3u), rnd(j, 6u)) - 0.5) * 0.8;
			way.y = mix(max(way.y, 0.03), way.y, open);
			way = normalize(way);
			float drag = mix(7.0, 14.0, rnd(j, 4u));
			float reach = mix(1.6, 3.9, rnd(f, 5u)) * mix(0.5, 1.2, rnd(j, 5u));
			float u = age / life;
			vec3 v;
			p = flight(way * 0.2, way * reach * drag * mix(0.4, 1.0, k), drag, 9.8 * 1.6, wind * 0.6, age, v);
			p.y = max(p.y, ground + 0.04);
			wide = mix(0.03, 0.085, rnd(j, 7u)) * mix(1.7, 0.8, k) * (1.0 + 4.0 * (1.0 - exp(-age * 2.4)));
			along = way * reach * 0.6 / float(max(spray_puffs - 1, 1)) * 0.78 * (1.0 - exp(-drag * age));
			roll = 0.0;
			tone = vec4(dust_color * mix(0.16, 0.6, rnd(j, 8u)), mix(0.75, 0.95, k) * smoothstep(0.0, 0.012, age) * pow(1.0 - u, 1.2));
			burn.z = mix(0.02, 0.5, u);
			burn.w = 0.1 * scale;
			cut.xy = vec2(0.7, 0.35);
			cut.w = 0.6;
		}
	} else if (kind == TAILS) {
		// what a burning piece leaves on its way: flame first, then smoke
		uint j = n / uint(tail_puffs);
		uint k = n % uint(tail_puffs);
		float until = mix(1.0, 3.1, rnd(j + 900u, 5u));
		// one in four is a big piece
		float fat = mix(0.5, 0.95, rnd(j + 900u, 6u)) * (j % 4u == 0u ? 1.7 : 1.0);
		float born;
		float gap = 0.022;
		if (k < 4u) {
			born = min(age, until) - float(k) * gap;      // the piece itself
		} else {
			float x = (float(k) - 4.0 + rnd(id, 2u)) / float(tail_puffs - 4);
			born = until * pow(x, 1.4);
			gap = until * 1.4 / float(tail_puffs - 4) * pow(x, 0.4);
		}
		float t = age - born;
		float flame = mix(0.10, 0.26, rnd(id, 3u)) * mix(0.8, 1.3, fat);
		float life = mix(0.6, 1.9, rnd(id, 4u));
		if (born >= 0.0 && t > 0.0 && t < life && (k >= 4u || age < until)) {
			vec3 v;
			float rest;
			p = chunk(j, born, v, rest);
			float drift = t - (1.0 - exp(-3.0 * t)) / 3.0;
			p += v * 0.07 * (1.0 - exp(-6.0 * t));
			p += (wind + vec3(0.0, mix(0.7, 1.5, rnd(id, 5u)), 0.0)) * drift;
			p.y += (rest > 0.0 ? 1.3 : 0.3) * min(t, flame);
			p += (vec3(rnd(id, 6u), rnd(id, 7u), rnd(id, 8u)) - 0.5) * (0.04 + 0.45 * drift);
			float dying = 1.0 - smoothstep(0.55, 1.0, born / until) * 0.65;
			wide = mix(0.055, 0.1, rnd(id, 9u)) * fat * dying * (1.0 + 3.2 * pow(t, 0.7));
			along = v * gap * 1.25;
			roll += (rnd(id, 10u) - 0.5) * t * 2.0;
			float u = t / life;
			float cold = t / flame;
			tone = vec4(smoke_color * mix(0.8, 1.5, rnd(id, 11u)), 0.3 * dying * smoothstep(0.35, 1.5, cold) * pow(1.0 - u, 1.4));
			burn = vec4(mix(1.2, 0.5, min(cold, 1.0)), (1.0 - smoothstep(0.4, 1.0, cold)) * mix(0.6, 1.1, rnd(id, 12u)), mix(0.0, 0.3, u), 0.08 * scale);
			cut.xy = vec2(mix(0.45, 1.0, min(cold * 0.6, 1.0)), 0.5);
			cut.w = min(cold, 2.0);
		}
	} else if (kind == BALL) {
		// AnyFireBlast moves the lumps and sorts them: they cool down and turn into smoke here
		vec4 l = lump;
		id = uint(l.w + 0.5) + 60000u;
		float u = age / 5.8;
		if (u >= 0.0 && u < 1.0) {
			p = l.xyz + wind * (age - (1.0 - exp(-1.2 * age)) / 1.2);
			wide = ball_radius * mix(0.36, 0.58, rnd(id, 2u));
			p.y = max(p.y, ground + wide * 0.45);
			roll = rnd(id, 1u) * TAU + (rnd(id, 3u) - 0.5) * age * 1.4;
			float T = 0.3 + 1.15 * exp(-age * mix(0.75, 1.5, rnd(id, 4u)));
			tone = vec4(smoke_color * mix(0.5, 1.1, rnd(id, 5u)), 0.96 * smoothstep(0.0, 0.02, age) * pow(1.0 - u, 1.3));
			burn = vec4(T, smoothstep(0.4, 0.62, T), mix(0.0, 0.3, u), 0.6 * scale);
			cut = vec4(mix(0.4, 1.3, smoothstep(0.2, 0.7, u)), 0.15, rnd(id, 21u) < 0.5 ? -1.0 : 1.0, u * 2.0);
		}
	} else if (age >= 0.0 && age < 0.16) {
		// flash: a glare over everything for a few frames
		flash = exp(-age / 0.030);
		wide = 5.0;
		p.y = 0.8 * (1.0 - open);
		roll = 0.0;
	}

	if (part == 0) return mat4(vec4(p, wide), vec4(along, squash), tone, burn);
	return mat4(cut, vec4(roll, rim, flash, floor(rnd(id, 20u) * 15.999)), vec4(0.0), vec4(0.0));
}

// The quad of a puff in the world. place, stretch: what blast_puff gives. eye, right, up, ahead: place
// and axes of the camera. bright: it is the flash.
// Gives the middle and half the width · its two axes, the second with half the height · the way to
// the camera.
mat4 blast_quad(vec4 place, vec4 stretch, float roll, bool bright, vec3 eye, vec3 right, vec3 up, vec3 ahead) {
	vec3 world = centre + place.xyz * scale;
	float wide = place.w * scale;
	if (bright) {
		if (side < 0.0 || dot(world - eye, ahead) < 0.1) wide = 0.0;
	} else if (other_side(world, ahead)) {
		wide = 0.0;
	}
	vec3 to_eye = normalize(eye - world);
	float tall = wide * stretch.w;
	// how much of the stretch is seen from here
	vec3 seen = (stretch.xyz - to_eye * dot(stretch.xyz, to_eye)) * scale;
	float len = length(seen);
	if (len > wide * 0.3) {
		up = seen / len;
		right = normalize(cross(up, to_eye));
		tall = wide + len;
	} else {
		float c = cos(roll);
		float s = sin(roll);
		vec3 r = right * c + up * s;
		up = up * c - right * s;
		right = r;
	}
	return mat4(vec4(world, wide), vec4(right, 0.0), vec4(up, tall), vec4(to_eye, 0.0));
}

// Which part of the picture goes in a corner (-1..1) of the quad.
vec2 blast_picture(vec2 corner, float turned_over, float tile) {
	return (vec2(corner.x * turned_over, -corner.y) * 0.5 + 0.5 + vec2(mod(tile, 4.0), floor(tile / 4.0))) * 0.25;
}

// puff: the picture at that point. corner: -1..1. rim: how much it fades towards the rim. room: metres
// to the scene behind it. far: metres to the camera.
// Gives colour times opacity, and opacity · how light gets in from the right, from above and from the
// front · the light of its own.
mat4 puff_paint(vec4 puff, vec2 corner, float rim, float room, float far, vec4 tone, vec4 burn, vec4 cut) {
	float body = smoothstep(burn.z, burn.z + cut.x, puff.a) * clamp(room / burn.w, 0.0, 1.0) * smoothstep(0.15, 1.2, far);
	float fade = max(1.0 - dot(corner, corner), 0.0);
	body *= mix(1.0, fade * fade * (3.0 - 2.0 * fade), rim);
	vec4 paint = vec4(tone.rgb, 1.0) * body * tone.a;
	vec3 inlet = mix(vec3(puff.rg * 2.0 - 1.0, puff.b), vec3(0.0, 0.0, 0.72), vec3(cut.y));
	vec3 fire = paint.rgb * ambient * (0.35 + 0.65 * inlet.z);
	if (burn.y > 0.0) {
		// hotter in the thick of it, colder in its folds
		float T = burn.x * mix(0.62, 1.14, puff.a * puff.b);
		fire += textureLod(ramp, vec2(T / t_max, 0.5), 0.0).rgb * glow * burn.y * body;
		paint.a = max(paint.a, min(body * burn.y * 1.1, 1.0));
	}
	return mat4(paint, vec4(inlet, 0.0), vec4(fire, 0.0), vec4(0.0));
}

// How much of a light that comes from l is sent to the camera.
float puff_lit(vec3 l, vec3 view, vec3 inlet, float cover, vec3 axis_x, vec3 axis_y) {
	float got = inlet.z * (0.5 + 0.4 * dot(l, view)) + inlet.x * dot(l, axis_x) * 0.85 + inlet.y * dot(l, axis_y) * 0.85;
	// seen against the light, thin smoke glows
	return max(got, 0.0) + 0.35 * pow(max(-dot(l, view), 0.0), 3.0) * (1.0 - cover);
}

// The glare of the flash. in_sight: how much of its source can be seen.
vec3 blast_flash(vec2 corner, float strength, float in_sight) {
	float d = dot(corner, corner);
	return vec3(1.0, 0.80, 0.52) * (exp(-d * 7.0) * 2.4 + exp(-d * 40.0) * 14.0) * strength * in_sight * smoothstep(1.0, 0.5, d);
}
