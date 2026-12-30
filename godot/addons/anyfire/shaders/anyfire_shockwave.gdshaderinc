// The pressure wave of an explosion. Used by anyfire_shockwave.gdshader.
//
// Plain functions: no Godot built-ins in here. The three.js version of AnyFire converts this very
// file to WGSL (web/tools/generate.mjs).

uniform float strength = 1.0;

// normal, view: of a point of the sphere, in the space of the camera.
// Gives how much the picture behind moves (share of the screen, y up), its extra light, its opacity.
vec4 shock_look(vec3 normal, vec3 view) {
	float rim = 1.0 - clamp(dot(normal, view), 0.0, 1.0);
	float ring = smoothstep(0.55, 0.9, rim) * (1.0 - smoothstep(0.94, 1.0, rim));
	return vec4(normal.xy * ring * 0.018 * strength, ring * 0.05 * strength, clamp(ring * 4.0, 0.0, 1.0) * min(strength * 3.0, 1.0));
}
