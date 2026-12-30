// Body shared by anyfire_burnable.gdshader and anyfire_burnable_double.gdshader.
#include "res://addons/anyfire/shaders/anyfire_output.gdshaderinc"
#include "res://addons/anyfire/shaders/anyfire_char.gdshaderinc"

uniform vec4 albedo : source_color = vec4(1.0);
uniform sampler2D albedo_tex : source_color, filter_linear_mipmap_anisotropic, hint_default_white;
uniform sampler2D normal_tex : hint_normal, filter_linear_mipmap_anisotropic;
uniform sampler2D rough_tex : filter_linear_mipmap_anisotropic, hint_default_white;
uniform sampler2D metal_tex : filter_linear_mipmap_anisotropic, hint_default_white;
uniform vec4 rough_channel = vec4(0.0, 1.0, 0.0, 0.0);
uniform vec4 metal_channel = vec4(0.0, 0.0, 1.0, 0.0);
uniform float roughness : hint_range(0.0, 1.0) = 1.0;
uniform float metallic : hint_range(0.0, 1.0) = 0.0;
uniform float normal_scale = 1.0;
uniform bool use_normal = false;
uniform vec3 uv_scale = vec3(1.0);
uniform vec3 uv_offset = vec3(0.0);
uniform float scissor = 0.0;
uniform bool vertex_color = false;
uniform vec3 backlight : source_color = vec3(0.0);

uniform sampler3D burn_field : filter_linear, repeat_disable;
// Place of a point of the mesh in the burn field (0..1), and size of the field (m). Everything here
// is measured on the object itself, so the char goes with it when it is pushed, thrown or turned.
uniform mat4 mesh_to_field = mat4(1.0);
uniform vec3 field_size = vec3(1.0);
// 0..1, so that two equal objects do not crack alike
uniform float variation = 0.0;
uniform bool burnable = false;
// size of the char cells (m)
uniform float char_size = 0.08;

varying vec3 field_pos;

void vertex() {
	field_pos = (mesh_to_field * vec4(VERTEX, 1.0)).xyz;
	if (burnable && vanish > 0.0) {
		// leaves shrivel and droop before they go
		vec4 f = textureLod(burn_field, field_pos, 0.0);
		VERTEX -= NORMAL * f.b * 0.04;
	}
}

void fragment() {
	vec2 uv = UV * uv_scale.xy + uv_offset.xy;
	vec4 base = texture(albedo_tex, uv) * albedo;
	if (vertex_color) base *= COLOR;
	float rough = dot(texture(rough_tex, uv), rough_channel) * roughness;
	float metal = dot(texture(metal_tex, uv), metal_channel) * metallic;
	vec3 glow = vec3(0.0);
	if (scissor > 0.0 && base.a < scissor) discard;

	if (burnable) {
		vec4 f = textureLod(burn_field, field_pos, 0.0);
		vec3 at = field_pos * field_size / char_size + variation * 61.0;      // in char cells
		if (char_hole(f, at) > 0.0) discard;
		mat4 look = char_look(f, at, vec4(base.rgb, rough), metal, OUTPUT_IS_SRGB);
		base.rgb = look[0].rgb;
		rough = look[0].a;
		glow = look[1].rgb;
		metal = look[1].a;
	}
	ALBEDO = base.rgb;
	ROUGHNESS = rough;
	METALLIC = metal;
	EMISSION = OUTPUT_IS_SRGB ? to_srgb(glow) : glow;
	BACKLIGHT = backlight;
	if (use_normal) {
		NORMAL_MAP = texture(normal_tex, uv).rgb;
		NORMAL_MAP_DEPTH = normal_scale;
	}
	if (!FRONT_FACING) NORMAL = -NORMAL;
}
