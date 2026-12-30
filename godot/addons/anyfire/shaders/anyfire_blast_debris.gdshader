// Dirt and broken pieces thrown by an explosion: small solid shapes that tumble, bounce and lie on
// the ground. Being solid, the fire is drawn around them: dark in front of it, veiled inside.
shader_type spatial;
render_mode world_vertex_coords, cull_back, specular_schlick_ggx;

#include "res://addons/anyfire/shaders/anyfire_blast_debris.gdshaderinc"

varying flat vec3 tone;
varying flat vec3 hot;

void vertex() {
	// UV2: number of the piece, how big its kind is (0 dirt, 1 pieces)
	mat4 b = blast_piece(uint(UV2.x + 0.5), UV2.y > 0.5, VERTEX - MODEL_MATRIX[3].xyz, NORMAL, CAMERA_POSITION_WORLD, -INV_VIEW_MATRIX[2].xyz, 1.0 / (VIEWPORT_SIZE.y * PROJECTION_MATRIX[1][1]));
	VERTEX = b[0].xyz;
	NORMAL = b[1].xyz;
	tone = b[2].rgb;
	hot = blast_piece_glow(b[0].w);
}

void fragment() {
	ALBEDO = tone;
	ROUGHNESS = 0.9;
	SPECULAR = 0.3;
	EMISSION = hot;
}
