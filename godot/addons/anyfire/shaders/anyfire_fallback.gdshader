// Procedural flame for renderers without compute shaders (Compatibility, web). Nothing is
// simulated: see anyfire_noise_flame.gdshaderinc. Internal: AnyFireFallback fills every uniform.
shader_type spatial;
render_mode unshaded, blend_mix, cull_disabled, depth_draw_never, shadows_disabled, fog_disabled, ambient_light_disabled;

#include "res://addons/anyfire/shaders/anyfire_output.gdshaderinc"
#include "res://addons/anyfire/shaders/anyfire_noise_flame.gdshaderinc"

uniform float power[40];

varying vec2 p;                          // -1..1 across, 0..1 along
varying float dice;

void vertex() {
	vec3 at = (MODEL_MATRIX * vec4(CUSTOM0.xyz, 1.0)).xyz;
	p = vec2(UV.x * 2.0 - 1.0, 1.0 - UV.y);
	dice = CUSTOM0.w;
	float share = uneven ? power[VERTEX_ID / 4] : 1.0;
	vec3 world = noise_flame_corner(p, at, dice, share, CAMERA_POSITION_WORLD, INV_VIEW_MATRIX[0].xyz);
	VERTEX = (inverse(MODEL_MATRIX) * vec4(world, 1.0)).xyz;
}

void fragment() {
	vec4 flame = noise_flame(p, dice);
	ALBEDO = OUTPUT_IS_SRGB ? to_srgb(flame.rgb) : flame.rgb;
	ALPHA = flame.a;
}
