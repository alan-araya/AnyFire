// Pressure wave of an explosion: a sphere that bends the picture behind it at its rim.
shader_type spatial;
render_mode unshaded, cull_back, depth_draw_never, shadows_disabled, fog_disabled;

#include "res://addons/anyfire/shaders/anyfire_shockwave.gdshaderinc"

uniform sampler2D screen : hint_screen_texture, repeat_disable, filter_linear;

void fragment() {
	vec4 s = shock_look(NORMAL, VIEW);
	ALBEDO = textureLod(screen, SCREEN_UV - s.xy * vec2(1.0, -1.0), 0.0).rgb * (1.0 + s.z);
	ALPHA = s.w;
	LIGHT_VERTEX = vec3(0.0, 0.0, 1e6);      // no decals on it
}
