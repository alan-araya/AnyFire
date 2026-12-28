// Sparks of an explosion: a halo of fine ones that the air stops at once, and heavier ones that fly
// in arcs, bounce and go out on the ground. Each is a streak from where it was when the shutter
// opened to where it is now.
shader_type spatial;
render_mode unshaded, blend_add, depth_draw_never, cull_disabled, shadows_disabled, fog_disabled;

#include "res://addons/anyfire/shaders/anyfire_output.gdshaderinc"
#include "res://addons/anyfire/shaders/anyfire_blast_sparks.gdshaderinc"

varying flat vec3 heat;            // temperature, brightness, half its length (in widths)
varying vec2 across;               // in widths, from the axis of the streak

void vertex() {
	mat4 s = blast_spark(uint(UV2.x + 0.5), UV * 2.0 - 1.0, CAMERA_POSITION_WORLD, -INV_VIEW_MATRIX[2].xyz, 1.0 / (VIEWPORT_SIZE.y * PROJECTION_MATRIX[1][1]));
	POSITION = s[0].w > 0.0 ? PROJECTION_MATRIX * (VIEW_MATRIX * vec4(s[0].xyz, 1.0)) : NOWHERE;
	heat = s[1].xyz;
	across = s[2].xy;
}

void fragment() {
	vec3 c = blast_spark_light(across, heat);
	ALBEDO = OUTPUT_IS_SRGB ? to_srgb(c) : c;
	LIGHT_VERTEX = vec3(0.0, 0.0, 1e6);      // no decals on it
}
