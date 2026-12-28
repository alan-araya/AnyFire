// Moves the sparks of one fire and writes down what is needed to draw them. In Godot the engine's own
// particle system does this around the same functions (godot/addons/anyfire/shaders/
// anyfire_sparks.gdshader). Every fire has a stretch of one big pool, so all the sparks of a scene
// are drawn in one call.
layout(local_size_x = 64, local_size_y = 1, local_size_z = 1) in;

layout(set = 0, binding = 0, std140) uniform Params {
	vec4 clock;       // dt, time (s), place in the cycle before and after this step (0..1)
	vec4 range;       // how many sparks, first one in the pool, random number of this cycle, 1: forget them all
	vec4 birth;       // strength (0..1), born on a ball (0 or 1), height of the floor (m), seconds they last
	vec4 motion;      // speed (m/s), gravity (m/s²), radial speed (m/s), size of the eddies (m)
	vec4 extents;     // xyz size of the emitter (m) · w how much they follow the simulated air (0..1)
	vec4 burst;       // xyz speed of what throws them (world, m/s) · w size of a spark (m)
	vec4 wind;        // xyz (m/s) · w how bunched up they are born (0..1)
	vec4 frame_x;     // rows: emitter → world
	vec4 frame_y;
	vec4 frame_z;
	vec4 box_x;       // rows: world → uvw of the box of the fire
	vec4 box_y;
	vec4 box_z;
	vec4 turn_x;      // rows: axes of the box → world
	vec4 turn_y;
	vec4 turn_z;
	vec4 colors[8];   // from the end of the life of a spark to its birth (HDR)
} P;

layout(set = 0, binding = 1) uniform sampler3D velocity_tex;
// three per spark: position and age · velocity and size · share of life, 1 if alive, -, -
layout(set = 0, binding = 2, std430) restrict buffer State { vec4 data[]; } S;
// the same three, for the vertex shader: position and share of life left · velocity and size · colour
layout(set = 0, binding = 3, rgba32f) uniform restrict writeonly image2D picture;

#include "anyfire_spark_motion.gdshaderinc"

vec3 rows(vec4 x, vec4 y, vec4 z, vec4 p) {
	return vec3(dot(x, p), dot(y, p), dot(z, p));
}

void main() {
	uint i = gl_GlobalInvocationID.x;
	if (i >= uint(P.range.x)) return;
	uint at = uint(P.range.y) + i;
	vec4 a = S.data[at * 3u];
	vec4 b = S.data[at * 3u + 1u];
	vec4 c = S.data[at * 3u + 2u];
	float dt = P.clock.x;

	// each spark is born at its own moment of the cycle
	float mine = float(i) / P.range.x * (1.0 - P.wind.w);
	float was = P.clock.z;
	float is = P.clock.w;
	bool born = is > was ? (mine >= was && mine < is) : (mine >= was || mine < is);
	if (P.range.w > 0.5) {
		c.y = 0.0;
	} else if (born) {
		uint n = i * 7919u + uint(P.range.z) * 31u;
		vec3 r = spark_birth(n, P.birth.y > 0.5);
		vec3 luck = spark_luck(n + 977u);
		vec3 p = rows(P.frame_x, P.frame_y, P.frame_z, vec4(r * P.extents.xyz, 1.0));
		p.y = max(p.y, 2.0 * P.birth.z - p.y);
		a = vec4(p, 0.0);
		b = vec4(spark_launch(r, luck, P.burst.xyz, P.motion.x, P.motion.z), P.burst.w * (0.45 + luck.y * 0.9));
		c = vec4(0.6 + luck.z * 0.8, luck.x < P.birth.x ? 1.0 : 0.0, 0.0, 0.0);
	} else if (c.y > 0.5) {
		a.w += dt / P.birth.w;
		vec3 field = vec3(0.0);
		float inside = 0.0;
		if (P.extents.w > 0.0) {
			vec3 uvw = rows(P.box_x, P.box_y, P.box_z, vec4(a.xyz, 1.0));
			vec3 edge = min(uvw, 1.0 - uvw);
			inside = smoothstep(0.0, 0.06, min(edge.x, min(edge.y, edge.z))) * P.extents.w;
			field = rows(P.turn_x, P.turn_y, P.turn_z, vec4(textureLod(velocity_tex, uvw, 0.0).xyz, 0.0));
		}
		vec3 v = spark_fly(a.xyz, b.xyz, P.wind.xyz, field, inside, P.motion.w, P.motion.x, P.motion.y, P.clock.y, dt);
		a = vec4(a.xyz + v * dt, a.w);
		b = vec4(v, b.w);
		if (a.w >= c.x) c.y = 0.0;
	}
	S.data[at * 3u] = a;
	S.data[at * 3u + 1u] = b;
	S.data[at * 3u + 2u] = c;

	float left = c.y > 0.5 ? clamp(1.0 - a.w / c.x, 0.0, 1.0) : 0.0;
	float k = left * 7.0;
	int low = int(min(floor(k), 6.0));
	vec3 color = mix(P.colors[low].xyz, P.colors[low + 1].xyz, k - float(low));
	ivec2 spot = ivec2(int(at % 256u) * 4, int(at / 256u));
	imageStore(picture, spot, vec4(a.xyz, left));
	imageStore(picture, spot + ivec2(1, 0), b);
	imageStore(picture, spot + ivec2(2, 0), vec4(color, 0.0));
}
