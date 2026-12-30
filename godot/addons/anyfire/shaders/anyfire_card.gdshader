// Draws a 2D fire: one layer of the simulated texture array on an upright quad that faces the
// camera. The picture itself is in anyfire_card_flame.gdshaderinc. Internal: AnyFire fills every
// uniform.
shader_type spatial;
render_mode unshaded, blend_premul_alpha, cull_disabled, depth_draw_never, shadows_disabled, fog_disabled, ambient_light_disabled;

uniform sampler2D depth_texture : hint_depth_texture, repeat_disable, filter_nearest;

#include "res://addons/anyfire/shaders/anyfire_card_flame.gdshaderinc"

instance uniform vec4 card = vec4(0.0, 1.0, 1.0, 1.0);       // layer, mirror (±1), opacity, scale of the fire
instance uniform vec4 frame = vec4(1.0, 1.5, 0.0, 0.0);      // width, height (m), offset of the bottom left corner
instance uniform vec4 glow = vec4(0.0);                      // emission centre (m), emission
instance uniform vec4 trail = vec4(0.0);                     // xy: see anyfire_volume_march.gdshaderinc (axes of the card)

varying vec2 metres;
varying float view_z;

void vertex() {
	metres = (UV * vec2(1.0, -1.0) + vec2(0.0, 1.0)) * frame.xy;
	vec3 world = card_point(MODEL_MATRIX[3].xyz, metres + frame.zw, CAMERA_POSITION_WORLD, INV_VIEW_MATRIX[0].xyz);
	VERTEX = (inverse(MODEL_MATRIX) * vec4(world, 1.0)).xyz;
	view_z = (VIEW_MATRIX * vec4(world, 1.0)).z;
}

void fragment() {
	float d = textureLod(depth_texture, SCREEN_UV, 0.0).r;
	vec4 v = INV_PROJECTION_MATRIX * vec4(SCREEN_UV * 2.0 - 1.0, d, 1.0);
	vec4 c = card_flame(metres, view_z - v.z / v.w, card, frame.xy, glow, trail.xy);
	ALBEDO = c.rgb;
	ALPHA = c.a;
	LIGHT_VERTEX = vec3(0.0, 0.0, 1e6);      // no decals on it
}
