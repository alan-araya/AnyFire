// One spark: a quad stretched along its motion that cools from yellow to dark red.
shader_type spatial;
render_mode unshaded, blend_add, depth_draw_never, cull_disabled, shadows_disabled, fog_disabled;

#include "res://addons/anyfire/shaders/anyfire_output.gdshaderinc"
#include "res://addons/anyfire/shaders/anyfire_spark_motion.gdshaderinc"

uniform float size = 0.006;
uniform float glow = 8.0;
uniform sampler2D ramp : filter_linear, repeat_disable;
uniform float t_max = 2.2;
uniform float stretch = 0.02;

varying float heat;

void vertex() {
	float pixel = 1.4 / (VIEWPORT_SIZE.y * PROJECTION_MATRIX[1][1]);
	vec4 c = spark_corner(VERTEX.xy, MODEL_MATRIX[3].xyz, MODEL_MATRIX[1].xyz, COLOR.a, size * INSTANCE_CUSTOM.y, CAMERA_POSITION_WORLD, pixel, stretch);
	heat = c.w;
	POSITION = PROJECTION_MATRIX * VIEW_MATRIX * vec4(c.xyz, 1.0);
}

void fragment() {
	vec3 c = textureLod(ramp, vec2(spark_temperature(COLOR.a) / t_max, 0.5), 0.0).rgb * glow * spark_shape(UV) * heat;
	ALBEDO = OUTPUT_IS_SRGB ? to_srgb(c) : c;
	LIGHT_VERTEX = vec3(0.0, 0.0, 1e6);      // no decals on it
}
