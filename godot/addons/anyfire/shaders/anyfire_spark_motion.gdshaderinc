// How the sparks fly and how one is drawn. Used by anyfire_sparks.gdshader and
// anyfire_spark_draw.gdshader.
//
// Plain functions: no Godot built-ins in here. The three.js version of AnyFire converts this very
// file to WGSL (web/tools/generate.mjs), so both engines move the sparks with the same code.

float spark_hash(uint n) {
	n = (n << 13U) ^ n;
	n = n * (n * n * 15731U + 789221U) + 1376312589U;
	return float(n & 0x7fffffffU) / 2147483647.0;
}

vec3 spark_luck(uint n) {
	return vec3(spark_hash(n), spark_hash(n + 71U), spark_hash(n + 139U));
}

// Where it is born inside the emitter, -1..1. ball: on the skin of a ball, not all over a box.
vec3 spark_birth(uint n, bool ball) {
	vec3 r = spark_luck(n) * 2.0 - 1.0;
	if (ball) r /= max(length(r), 0.6);
	return r;
}

// Its velocity when it leaves. r: where it was born; luck: three random numbers; burst: speed of what
// throws it (world, m/s).
vec3 spark_launch(vec3 r, vec3 luck, vec3 burst, float speed, float radial) {
	vec3 up = vec3(r.x * 0.5, 0.4 + luck.y, r.z * 0.5) * speed;
	vec3 out_dir = normalize(r + vec3(0.0, 0.35, 0.0) + vec3(1e-4));
	return up + burst * (0.3 + luck.z) + out_dir * radial * (0.25 + luck.z);
}

// cheap pseudo-curl
vec3 spark_stir(vec3 p, float t) {
	return vec3(
		sin(p.y * 1.7 + t * 1.3) + cos(p.z * 2.3 - t),
		sin(p.z * 1.9 - t * 0.7) * 0.6,
		sin(p.x * 2.1 + t * 0.9) + cos(p.y * 1.3 + t * 1.1)) * 0.5;
}

// Its velocity dt seconds later. field: velocity of the simulated air there; inside: how much of it
// it feels (0..1: away from the box of the fire there is only wind and a few eddies).
vec3 spark_fly(vec3 p, vec3 v, vec3 wind, vec3 field, float inside, float eddy, float speed, float gravity, float time, float dt) {
	vec3 whirl = spark_stir(p / max(eddy, 0.02), time * 2.0) * speed;
	vec3 air = wind + whirl * 0.6 + vec3(0.0, speed * 0.45, 0.0);
	air = mix(air, field + whirl * 0.35, inside);
	// light embers are dragged by the air, heavy sparks keep going
	float follow = gravity > 1.0 ? 1.2 : 4.0;
	v = mix(air, v, exp(-follow * dt));
	v.y -= gravity * dt;
	return v;
}

// A corner of its quad (world), stretched along the motion, and its heat in w. corner: -0.5..0.5.
// left: share of its life ahead (1 → 0). pixel: metres that a pixel and a half take there.
vec4 spark_corner(vec2 corner, vec3 centre, vec3 vel, float left, float size, vec3 camera, float pixel, float stretch) {
	float s = size * mix(0.4, 1.0, left);
	vec3 to_eye = camera - centre;
	// never thinner than a pixel and a half: far sparks dim instead of flickering
	float w = max(s, length(to_eye) * pixel);
	vec3 along = normalize(vel + vec3(0.0, 1e-4, 0.0));
	vec3 side = normalize(cross(along, to_eye) + vec3(1e-5));
	float len = w + length(vel) * stretch;
	return vec4(centre + side * corner.x * w * 2.0 + along * corner.y * len * 2.0, left * s / w);
}

// It cools from yellow to dark red: the temperature of its colour.
float spark_temperature(float left) {
	return mix(0.35, 1.15, left);
}

float spark_shape(vec2 uv) {
	vec2 d = uv * 2.0 - 1.0;
	return exp(-dot(d, d) * 3.0);
}
