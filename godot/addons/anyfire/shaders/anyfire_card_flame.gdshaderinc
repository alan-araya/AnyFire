// A 2D fire: where its card stands and what it looks like. Used by anyfire_card.gdshader.
//
// Plain functions: no Godot built-ins in here. The three.js version of AnyFire converts this very
// file to WGSL (web/tools/generate.mjs), so both engines draw the flame with the same code.

uniform sampler2DArray gas : filter_linear, repeat_disable;
uniform sampler2D ramp : filter_linear, repeat_disable;
uniform float t_max = 2.2;
uniform float brightness = 2.2;
uniform float flame_density = 16.0;
uniform float smoke_density = 6.0;
uniform float depth = 0.12;
uniform vec3 smoke_color : source_color = vec3(0.16);
uniform float smoke_glow = 1.0;
uniform float hold_hue = 0.18;
uniform vec3 reaction = vec3(0.0);           // light of the reaction zone (1/m)
uniform vec3 sun_light = vec3(0.0);
uniform vec3 ambient = vec3(0.01);
// -1: debug view, shows the bare quad (the trick, with the lid off)
uniform float reveal = 0.0;

float sstep(float a, float b, float x) {
	float t = clamp((x - a) / (b - a), 0.0, 1.0);
	return t * t * (3.0 - 2.0 * t);
}

// The card stands upright and faces the camera. `at`: the fire; `q`: metres from it, on the axes of
// the card; `camera`, `camera_right`: where the camera is and its right-hand side. All in the world.
vec3 card_point(vec3 at, vec2 q, vec3 camera, vec3 camera_right) {
	vec3 eye = normalize(camera - at);
	vec3 up = vec3(0.0, 1.0, 0.0);
	vec3 right = cross(up, eye);
	float flat_len = length(right);
	right = flat_len > 1e-3 ? right / flat_len : camera_right;
	// seen from above an upright card would become a line: lean it back towards the camera
	float steep = smoothstep(0.35, 0.95, abs(eye.y));
	vec3 lean = normalize(cross(eye, right));
	up = normalize(mix(up, lean, steep * 0.75));
	return at + right * q.x + up * q.y;
}

// cubic B-spline from 4 bilinear taps: no diamond pattern when the card fills the screen
vec4 smooth_gas(vec2 uv, float layer) {
	vec2 n = vec2(textureSize(gas, 0).xy);
	vec2 p = uv * n - 0.5;
	vec2 f = fract(p);
	p -= f;
	vec2 f2 = f * f;
	vec2 f3 = f2 * f;
	vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0;
	vec2 w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
	vec2 w3 = f3 / 6.0;
	vec2 w2 = 1.0 - w0 - w1 - w3;
	vec2 g0 = w0 + w1;
	vec2 g1 = w2 + w3;
	vec2 h0 = (p - 0.5 + w1 / g0) / n;
	vec2 h1 = (p + 1.5 + w3 / g1) / n;
	return (textureLod(gas, vec3(h0.x, h0.y, layer), 0.0) * g0.x + textureLod(gas, vec3(h1.x, h0.y, layer), 0.0) * g1.x) * g0.y
		+ (textureLod(gas, vec3(h0.x, h1.y, layer), 0.0) * g0.x + textureLod(gas, vec3(h1.x, h1.y, layer), 0.0) * g1.x) * g1.y;
}

// metres: on the card, from its bottom left corner. gap: from the card to the opaque scene behind it (m).
//   card: layer, mirror (±1), opacity, scale of the fire · size: width, height (m)
//   glow: centre of the emission (m), emission · trail: see anyfire_volume_march.gdshaderinc (axes of the card)
// Returns the colour, already multiplied by the opacity in w.
vec4 card_flame(vec2 metres, float gap, vec4 card, vec2 size, vec4 glow, vec2 trail) {
	vec2 uv = metres / size;
	if (card.y < 0.0) uv.x = 1.0 - uv.x;
	vec4 g = smooth_gas(uv, card.x);
	g.rg *= 1.0 - sstep(0.15, 1.0, dot(metres / size * 2.0 - 1.0, trail));
	// The optical depth is integrated as if the flame were `depth` metres thick, so the colours match
	// the 3D version.
	float thick = depth * card.w;
	float smoke = g.r * g.r / (g.r + 0.12) * smoke_density / card.w * thick;
	float flame = sstep(0.1, 0.34, g.g) * g.g * flame_density / card.w * thick;
	float sigma = smoke + flame;
	vec3 tint = textureLod(ramp, vec2(0.75 / t_max, 0.5), 0.0).rgb;
	tint /= max(max(tint.r, tint.g), max(tint.b, 1e-3));

	// fade where the card cuts through walls, floors or characters
	float soft = clamp(gap / max(thick, 0.02) + 0.5, 0.0, 1.0);

	vec3 color = vec3(0.0);
	float alpha = 0.0;
	if (sigma > 0.001) {
		vec3 fire = textureLod(ramp, vec2(g.g / t_max, 0.5), 0.0).rgb * brightness * (1.0 + min(g.a, 6.0) * 0.12);
		vec2 to = (uv * size - glow.xy) / card.w;
		vec3 lit = (tint * glow.z / (dot(to, to) * 14.0 + 0.12) * smoke_glow + sun_light * 0.45 + ambient) * smoke_color;
		alpha = 1.0 - exp(-sigma);
		color = (fire * flame + lit * smoke) / sigma * alpha;
		color /= 1.0 + max(max(color.r, color.g), color.b) * hold_hue;
	}
	color += reaction * g.a * (0.2 + 3.2 * clamp(g.b * (1.0 - g.b), 0.0, 0.25)) * depth * (1.0 - alpha);
	color *= soft * card.z;
	alpha *= soft * card.z;
	if (reveal > 0.0) {
		// the bare card: black, with a thin frame
		vec2 e = min(uv, 1.0 - uv) * size;
		float line = 1.0 - step(0.006, min(e.x, e.y));
		color = mix(color, color + vec3(0.02) + line * vec3(0.5), reveal);
		alpha = mix(alpha, 1.0, reveal);
	}
	return vec4(color, alpha);
}
