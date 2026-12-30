// What an explosion raises that is not solid: the dust that runs along the ground, the spray of dirt
// of the first instant, the tails of the burning pieces, the flash and, where nothing is simulated,
// the fireball itself.
//
// Its light is written as if it were specular and its ALBEDO is black: a decal on the ground paints
// the ALBEDO of whatever is inside it, and would show on the empty corners of the puffs.
//
// The Compatibility renderer draws the whole mesh once more for each light that casts shadows and
// adds it on top, so the puffs in front would not cover the light of those behind. There the lights
// that matter come as uniforms. It also blends after the tone mapping: only a plain mix of colours
// stays in range.
shader_type spatial;
#if CURRENT_RENDERER == RENDERER_COMPATIBILITY
render_mode world_vertex_coords, unshaded, blend_mix, depth_draw_never, cull_disabled, shadows_disabled, fog_disabled, ambient_light_disabled;
#else
render_mode world_vertex_coords, blend_premul_alpha, depth_draw_never, cull_disabled, shadows_disabled, fog_disabled, ambient_light_disabled;
#endif

#include "res://addons/anyfire/shaders/anyfire_output.gdshaderinc"
#include "res://addons/anyfire/shaders/anyfire_blast_puffs.gdshaderinc"

uniform sampler2D picture : filter_linear_mipmap, repeat_disable;
uniform sampler2D depth_texture : hint_depth_texture, repeat_disable, filter_nearest;
uniform vec4 lumps[96];          // the fireball: where each lump is, its number
#if CURRENT_RENDERER == RENDERER_COMPATIBILITY
uniform vec3 sun_dir = vec3(0.0, 1.0, 0.0);
uniform vec3 sun_light = vec3(0.0);                   // linear
uniform vec3 lamp_at = vec3(0.0);                     // light of the fire
uniform vec4 lamp = vec4(0.0, 0.0, 0.0, 1.0);         // linear, range
uniform vec4 flash_light = vec4(0.0, 0.0, 0.0, 1.0);

varying flat vec3 from_sun;      // where each light comes from (view space) and what arrives
varying flat vec3 from_lamp;
varying flat vec3 lamp_here;
varying flat vec3 from_flash;
varying flat vec3 flash_here;
#endif

varying flat vec3 axis_x;        // axes of the picture, view space
varying flat vec3 axis_y;
varying flat vec4 tone;          // colour, opacity
varying flat vec4 burn;          // temperature, brightness, how much is eaten away, softness (m)
varying flat vec4 cut;           // how gradual its outline is, how flat its light, picture turned over, blur
varying flat vec4 glare;         // flash: where its middle is on the screen, depth, strength
varying vec2 spot;
varying vec3 round_;             // place in the quad, how much it fades towards the rim
// set per pixel, for light()
varying vec3 inlet;              // how light gets in from the right, from above, from the front
varying vec4 paint;              // colour times opacity, opacity

#if CURRENT_RENDERER == RENDERER_COMPATIBILITY
// what an omni light of the engine would give at that distance
vec3 arriving(vec4 light, float d) {
	float window = max(1.0 - pow(d / light.w, 4.0), 0.0);
	return light.rgb * window * window / max(d, 0.5);
}
#endif

void vertex() {
	// UV2: number of the puff, what it is
	uint n = uint(UV2.x + 0.5);
	uint kind = uint(UV2.y + 0.5);
	vec2 corner = UV * 2.0 - 1.0;
	vec4 lump = kind == BALL ? lumps[n] : vec4(0.0);
	mat4 a = blast_puff(n, kind, lump, 0);
	mat4 b = blast_puff(n, kind, lump, 1);
	mat4 q = blast_quad(a[0], a[1], b[1].x, kind == FLASH, CAMERA_POSITION_WORLD, INV_VIEW_MATRIX[0].xyz, INV_VIEW_MATRIX[1].xyz, -INV_VIEW_MATRIX[2].xyz);
	tone = a[2];
	burn = a[3];
	cut = b[0];
	round_ = vec3(corner, b[1].y);
	glare = vec4(0.0, 0.0, 0.0, b[1].z);
	vec3 world = q[0].xyz;
	VERTEX = world + (q[1].xyz * corner.x * q[0].w + q[2].xyz * corner.y * q[2].w) * step(1e-5, q[0].w);
	NORMAL = q[3].xyz;
#if CURRENT_RENDERER == RENDERER_COMPATIBILITY
	mat3 turn = mat3(VIEW_MATRIX);
	from_sun = turn * sun_dir;
	from_lamp = turn * normalize(lamp_at - world + vec3(0.0, 1e-3, 0.0));
	lamp_here = kind == BALL ? vec3(0.0) : arriving(lamp, distance(lamp_at, world));
	vec3 burst = centre + vec3(0.0, 0.9 * scale, 0.0);
	from_flash = turn * normalize(burst - world + vec3(0.0, 1e-3, 0.0));
	flash_here = kind == BALL ? vec3(0.0) : arriving(flash_light, distance(burst, world));
#endif
	axis_x = mat3(VIEW_MATRIX) * q[1].xyz * cut.z;
	axis_y = mat3(VIEW_MATRIX) * q[2].xyz;
	spot = blast_picture(corner, cut.z, b[1].w);
	POSITION = PROJECTION_MATRIX * (VIEW_MATRIX * vec4(VERTEX, 1.0));
	if (kind == FLASH) {
		// in front of everything: fragment() finds out how much of the source is in sight
		spot = corner;
		vec4 at = VIEW_MATRIX * vec4(world, 1.0);
		vec4 clip = PROJECTION_MATRIX * at;
		glare.xy = clip.xy / clip.w * 0.5 + 0.5;
		glare.z = at.z;
		POSITION.z = POSITION.w * 0.9999;
	}
}

float view_z(vec2 uv, mat4 inv_projection) {
	float depth = textureLod(depth_texture, uv, 0.0).r;
#if CURRENT_RENDERER == RENDERER_COMPATIBILITY
	vec4 v = inv_projection * vec4(vec3(uv, depth) * 2.0 - 1.0, 1.0);
#else
	vec4 v = inv_projection * vec4(uv * 2.0 - 1.0, depth, 1.0);
#endif
	return v.z / v.w;
}

void fragment() {
	inlet = vec3(0.0);
	paint = vec4(0.0);
	vec3 fire = vec3(0.0);
	if (glare.w > 0.0) {
		const vec2 TAPS[5] = { vec2(0.0), vec2(0.8, 0.3), vec2(-0.8, 0.3), vec2(0.3, 1.0), vec2(-0.3, 0.6) };
		vec2 reach = vec2(PROJECTION_MATRIX[0][0], -PROJECTION_MATRIX[1][1]) * scale * 0.35 / -glare.z;
		vec2 middle = vec2(glare.x, 1.0 - glare.y);
		float in_sight = 0.0;
		for (int i = 0; i < 5; i++) in_sight += step(view_z(middle + TAPS[i] * reach, INV_PROJECTION_MATRIX), glare.z + scale) * 0.2;
		fire = blast_flash(spot, glare.w, in_sight);
	} else {
		// metres to the scene behind, along the ray
		float room = VERTEX.z - view_z(SCREEN_UV, INV_PROJECTION_MATRIX);
		mat4 m = puff_paint(texture(picture, spot, cut.w), round_.xy, round_.z, room, -VERTEX.z, tone, burn, cut);
		paint = m[0];
		inlet = m[1].xyz;
		fire = m[2].rgb;
	}
#if CURRENT_RENDERER == RENDERER_COMPATIBILITY
	vec3 light = sun_light * puff_lit(from_sun, VIEW, inlet, paint.a, axis_x, axis_y) + lamp_here * puff_lit(from_lamp, VIEW, inlet, paint.a, axis_x, axis_y) + flash_here * puff_lit(from_flash, VIEW, inlet, paint.a, axis_x, axis_y);
	fire += paint.rgb * light;
	fire /= max(paint.a, 1e-3);
	if (glare.w > 0.0) {
		paint.a = 1.0 - exp(-fire.r * 1e-3);
		fire = vec3(5.0, 4.2, 3.0);
	}
	ALBEDO = to_srgb(fire);
	ALPHA = paint.a;
#else
	ALBEDO = vec3(0.0);
	EMISSION = fire;
	ALPHA = paint.a;
	ROUGHNESS = 1.0;
#endif
}

#if CURRENT_RENDERER != RENDERER_COMPATIBILITY
void light() {
	SPECULAR_LIGHT += paint.rgb * puff_lit(LIGHT, VIEW, inlet, paint.a, axis_x, axis_y) * ATTENUATION * LIGHT_COLOR / PI;
}
#endif
