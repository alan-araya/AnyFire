// Draws a simulated box of fire: a ray march inside a plain box mesh. Being an ordinary
// transparent material, it works in any scene, viewport, reflection probe and in the editor,
// with no compositor setup. The march itself is in anyfire_volume_march.gdshaderinc.
// Internal: AnyFire fills every uniform.
shader_type spatial;
render_mode unshaded, blend_premul_alpha, cull_front, depth_test_disabled, depth_draw_never, shadows_disabled, fog_disabled, ambient_light_disabled;

uniform sampler2D depth_texture : hint_depth_texture, repeat_disable, filter_nearest;
uniform float opacity = 1.0;

#include "res://addons/anyfire/shaders/anyfire_volume_march.gdshaderinc"

varying vec3 local_eye;
varying vec3 local_pos;

void vertex() {
	local_pos = VERTEX + 0.5;
	local_eye = (inverse(MODEL_MATRIX) * vec4(CAMERA_POSITION_WORLD, 1.0)).xyz + 0.5;
}

void fragment() {
	// metres, box axes, origin at the corner
	vec3 eye = local_eye * box_size;
	vec3 dir = local_pos * box_size - eye;
	float reach = length(dir);
	dir /= reach;
	if (PROJECTION_MATRIX[3][3] > 0.5) {
		// orthographic camera: parallel rays
		dir = normalize((inverse(MODEL_MATRIX) * vec4(-INV_VIEW_MATRIX[2].xyz, 0.0)).xyz * box_size);
		eye = local_pos * box_size - dir * 1000.0;
		reach = 1000.0;
	}

	// how far the opaque scene is along this ray
	float depth = textureLod(depth_texture, SCREEN_UV, 0.0).r;
	vec4 v = INV_PROJECTION_MATRIX * vec4(SCREEN_UV * 2.0 - 1.0, depth, 1.0);
	v.xyz /= v.w;
	float t_scene;
	if (PROJECTION_MATRIX[3][3] > 0.5) {
		t_scene = reach + (VERTEX.z - v.z);
	} else {
		t_scene = reach * v.z / VERTEX.z;      // same ray: distances scale with the view depth
	}

	vec4 c = march(eye, dir, t_scene, FRAGCOORD.xy);
	ALBEDO = c.rgb * opacity;
	ALPHA = c.a * opacity;
	// Decals are painted on whatever surface is inside them, and the side of the box where the ray
	// starts would do: this takes it out of their reach (a scorch mark would float in the flames).
	LIGHT_VERTEX = vec3(0.0, 0.0, 1e6);
}
