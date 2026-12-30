// Glow laid over any material (material_overlay): coals, charred wood, hot metal, runes, the
// wax around a wick. Noise that breathes, stronger in the gaps, or a soft halo around a point.
// (No fog: it would take the fake LIGHT_VERTEX below for a point far away and hide the glow.)
shader_type spatial;
render_mode unshaded, blend_add, depth_draw_never, shadows_disabled, fog_disabled;

#include "res://addons/anyfire/shaders/anyfire_output.gdshaderinc"
#include "res://addons/anyfire/shaders/anyfire_ember_glow.gdshaderinc"

uniform vec3 color : source_color = vec3(1.0, 0.22, 0.03);

varying vec3 world_pos;

void vertex() {
	world_pos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
}

void fragment() {
	float hot = ember_glow(world_pos, TIME);
	ALBEDO = OUTPUT_IS_SRGB ? to_srgb(to_linear(color) * hot) : color * hot;
	LIGHT_VERTEX = vec3(0.0, 0.0, 1e6);      // no decals on it
}
