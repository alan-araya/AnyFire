// Burn mark of an explosion. It is projected on whatever solid surface is inside its box, by depth,
// and only darkens it: right in any light, in the three renderers and on uneven ground. (A Decal
// has a colour of its own to be lit, does not exist in Compatibility and also paints the smoke.)
shader_type spatial;
render_mode unshaded, blend_premul_alpha, cull_front, depth_test_disabled, depth_draw_never, shadows_disabled, fog_disabled;

#include "res://addons/anyfire/shaders/anyfire_output.gdshaderinc"
#include "res://addons/anyfire/shaders/anyfire_scorch.gdshaderinc"

uniform sampler2D depth_texture : hint_depth_texture, repeat_disable, filter_nearest;

varying flat mat4 to_box;
varying flat vec2 room;            // width of the box (m), 0

void vertex() {
	to_box = inverse(MODEL_MATRIX);
	room = vec2(length(MODEL_MATRIX[0].xyz), 0.0);
}

void fragment() {
	float depth = textureLod(depth_texture, SCREEN_UV, 0.0).r;
#if CURRENT_RENDERER == RENDERER_COMPATIBILITY
	vec4 v = INV_PROJECTION_MATRIX * vec4(vec3(SCREEN_UV, depth) * 2.0 - 1.0, 1.0);
#else
	vec4 v = INV_PROJECTION_MATRIX * vec4(SCREEN_UV * 2.0 - 1.0, depth, 1.0);
#endif
	v.xyz /= v.w;
	vec3 n = normalize(cross(dFdy(v.xyz), dFdx(v.xyz)));
	vec3 p = (to_box * (INV_VIEW_MATRIX * vec4(v.xyz, 1.0))).xyz;
	// The size of the pixel on the ground, not the derivatives: these jump at the outline of things.
	float pixel = -v.z * 2.0 / (VIEWPORT_SIZE.y * PROJECTION_MATRIX[1][1]);
	vec4 c = scorch_look(p, dot(n, mat3(VIEW_MATRIX) * normalize(MODEL_MATRIX[1].xyz)), pixel * float(textureSize(mark, 0).x) / room.x);
	ALBEDO = OUTPUT_IS_SRGB ? to_srgb(c.rgb) : c.rgb;
	ALPHA = c.a;
	LIGHT_VERTEX = vec3(0.0, 0.0, 1e6);
}
