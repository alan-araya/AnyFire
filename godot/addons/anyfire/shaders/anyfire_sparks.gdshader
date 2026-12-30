// Sparks and embers: particles carried by the simulated air (3D fires) or by cheap curl noise
// (2D fires, or outside the box).
shader_type particles;
render_mode keep_data;

#include "res://addons/anyfire/shaders/anyfire_spark_motion.gdshaderinc"

uniform vec3 emitter_size = vec3(0.1);
uniform bool ball = false;                          // born on the skin of a ball, not all over a box
uniform float floor_y = -1e6;                       // and never below this height
uniform float speed = 1.2;
uniform float gravity = 0.0;
uniform float carry : hint_range(0.0, 1.0) = 0.0;   // 1: follow the velocity field
uniform float strength : hint_range(0.0, 1.0) = 1.0;
uniform vec3 burst = vec3(0.0);
uniform float radial = 0.0;
uniform vec3 wind = vec3(0.0);
uniform float eddy = 0.25;
uniform sampler3D velocity_field : filter_linear, repeat_disable;
uniform mat4 world_to_box = mat4(1.0);   // world → uvw of the box
uniform mat3 box_to_world = mat3(1.0);

void start() {
	uint n = NUMBER * 7919U + RANDOM_SEED + uint(TIME * 97.0) * 31U;
	vec3 r = spark_birth(n, ball);
	vec3 q = spark_luck(n + 977U);
	ACTIVE = q.x < strength;
	vec3 at = (EMISSION_TRANSFORM * vec4(r * emitter_size, 1.0)).xyz;
	at.y = max(at.y, 2.0 * floor_y - at.y);
	TRANSFORM[3].xyz = at;
	VELOCITY = spark_launch(r, q, mat3(EMISSION_TRANSFORM) * burst, speed, radial);
	CUSTOM = vec4(0.0, 0.45 + q.y * 0.9, 0.6 + q.z * 0.8, 0.0);   // age, size, life
	COLOR = vec4(1.0);
	TRANSFORM[1].xyz = VELOCITY;   // the draw shader stretches the spark along it
}

void process() {
	CUSTOM.x += DELTA / LIFETIME;
	vec3 p = TRANSFORM[3].xyz;
	vec3 field = vec3(0.0);
	float inside = 0.0;
	if (carry > 0.0) {
		vec3 uvw = (world_to_box * vec4(p, 1.0)).xyz;
		vec3 edge = min(uvw, 1.0 - uvw);
		inside = smoothstep(0.0, 0.06, min(edge.x, min(edge.y, edge.z))) * carry;
		field = box_to_world * textureLod(velocity_field, uvw, 0.0).xyz;
	}
	VELOCITY = spark_fly(p, VELOCITY, wind, field, inside, eddy, speed, gravity, TIME, DELTA);
	float left = clamp(1.0 - CUSTOM.x / CUSTOM.z, 0.0, 1.0);
	if (left <= 0.0) ACTIVE = false;
	COLOR.a = left;
	TRANSFORM[1].xyz = VELOCITY;
}
