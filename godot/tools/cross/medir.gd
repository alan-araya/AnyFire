extends SceneTree
## Grava o que o AnyFire faz no Godot, passo a passo, para as outras engines conferirem as delas:
## os parâmetros de cada passo, o estado do gás e a imagem. Quem compara é web/tools/parity.mjs.
##
##   godot --path . --fixed-fps 60 --disable-vsync --resolution 640x480 --script tools/cross/medir.gd -- <pasta> [caso ...] [--passos=N] [--agx] [--fov=GRAUS]
##
## Sem casos, faz todos (poucos segundos). Cada caso vira uma pasta com info.json, params.bin,
## gas_early.bin, gas.bin e godot.png (com --agx, com o tone mapping das cenas de exemplo). Serve também para saber se uma mudança nos shaders alterou a imagem: grave
## antes e depois e compare com web/tools/images.mjs.

const PROFILES := "res://addons/anyfire/profiles/"
## O gás também é gravado neste passo, quando as contas ainda têm de coincidir célula a célula.
const EARLY := 30
## caso: perfil, passos e o que muda no nó. "move" anda com o fogo; "card" usa a versão 2D; "object" queima
## um objeto das cenas de exemplo (grava também os parâmetros e o fim do campo de queima); "blast" detona o
## prefab da explosão, com o sorteio das partículas fixo, e grava a imagem nos quadros de "shots".
const CASES := {
	"arcane": {"profile": "arcane", "steps": 90},
	"barrel_fire": {"profile": "barrel_fire", "steps": 90},
	"brazier": {"profile": "brazier", "steps": 90},
	"campfire": {"profile": "campfire", "steps": 120, "props": {"floor_enabled": true}},
	"candle": {"profile": "candle", "steps": 90},
	"explosion": {"profile": "explosion", "steps": 90, "props": {"floor_enabled": true, "floor_offset": -0.35}},
	"fireball": {"profile": "fireball", "steps": 90},
	"flamethrower": {"profile": "flamethrower", "steps": 90},
	"gas_burner": {"profile": "gas_burner", "steps": 90},
	"ground_fire": {"profile": "ground_fire", "steps": 90, "props": {"floor_enabled": true}},
	"rocket": {"profile": "rocket", "steps": 90},
	"smoke_column": {"profile": "smoke_column", "steps": 90},
	"torch": {"profile": "torch", "steps": 90},
	"torch_swing": {"profile": "torch", "steps": 90, "move": "swing", "wind": [1.2, 0.0, 0.4]},
	"fireball_fly": {"profile": "fireball", "steps": 60, "move": "fly"},
	"campfire_solids": {"profile": "campfire", "steps": 90, "props": {"floor_enabled": true, "size": 0.8}, "wind": [2.0, 0.0, 0.0], "solids": true},
	"campfire_sparks": {"profile": "campfire", "steps": 90, "props": {"floor_enabled": true}, "sparks": true},
	"rocket_sparks": {"profile": "rocket", "steps": 60, "sparks": true},
	"embers": {"profile": "campfire", "steps": 90, "prefab": "campfire"},
	"burn_crate": {"object": "caixote", "steps": 300, "at": [0.0, 0.0, 0.6], "radius": 0.3},
	"burn_hay": {"object": "feno", "steps": 420, "at": [0.0, 0.3, 1.2], "radius": 0.35},
	"burn_tree": {"object": "arvore", "steps": 420, "at": [0.0, 1.6, 0.5], "radius": 0.5},
	"blast_ground": {"blast": 0.12, "steps": 130, "shots": [3, 15, 48, 90, 150]},
	"blast_air": {"blast": 4.0, "steps": 48, "shots": [3, 15, 48]},
	"card_torch": {"profile": "torch", "steps": 90, "card": true},
	"card_campfire": {"profile": "campfire", "steps": 90, "card": true},
	"card_candle": {"profile": "candle", "steps": 90, "card": true},
	"card_brazier": {"profile": "brazier", "steps": 90, "card": true},
	"card_smoke": {"profile": "smoke_column", "steps": 90, "card": true},
	"card_swing": {"profile": "torch", "steps": 90, "card": true, "move": "swing", "wind": [1.2, 0.0, 0.4]},
}

var _out := ""
var _todo: Array[String] = []
var _case := ""
var _d := {}
var _world: Node3D
var _cam: Camera3D
var _fire: AnyFire
var _explosion: AnyFireExplosion
var _burnable: AnyFireBurnable
var _burn := PackedByteArray()
var _burn_frames := []           # em que quadro cada passo da queima aconteceu
var _fire_from := -1             # em que quadro as chamas deram o primeiro passo
var _burn_last := -1.0
var _burn_log := []
var _params := PackedByteArray()
var _early := PackedByteArray()
var _track := []
var _n := 0
var _last := -1.0
var _start := 0
var _t0 := 0.0
var _ms: Array[float] = []
var _failed := 0
var _steps := 0                  # em vez dos passos de cada caso
var _agx := false
var _fov := 0.0                  # em vez da lente de cada caso


func _initialize() -> void:
	var a := OS.get_cmdline_user_args()
	if a.is_empty():
		push_error("uso: medir.gd -- <pasta> [caso ...]")
		quit(1)
		return
	_out = a[0]
	var names := PackedStringArray()
	for x in a.slice(1):
		if x.begins_with("--passos="):
			_steps = int(x.get_slice("=", 1))
		elif x.begins_with("--fov="):
			_fov = float(x.get_slice("=", 1))
		elif x == "--agx":
			_agx = true
			root.msaa_3d = Viewport.MSAA_4X
		else:
			names.append(x)
	for c in (names if not names.is_empty() else PackedStringArray(CASES.keys())):
		if CASES.has(c):
			_todo.append(c)
		else:
			push_error("caso desconhecido: " + c)
			_failed += 1
	process_frame.connect(_frame)


func _next() -> void:
	if _world != null:
		_world.free()
		_world = null
	if _todo.is_empty():
		quit(1 if _failed > 0 else 0)
		return
	_case = _todo.pop_front()
	_d = CASES[_case]
	_params.clear()
	_early.clear()
	_track.clear()
	_ms.clear()
	_burnable = null
	_explosion = null
	_burn.clear()
	_burn_frames.clear()
	_burn_log.clear()
	_burn_last = -1.0
	_fire_from = -1
	_n = 0
	_last = -1.0
	_start = Engine.get_process_frames()
	_build()
	if _fov > 0.0:
		_cam.fov = _fov


## A mesma cena para todos: chão, luz fraca e o fogo, com a câmera à distância do tamanho dele.
func _build() -> void:
	_world = Node3D.new()
	root.add_child(_world)
	var env := Environment.new()
	env.background_mode = Environment.BG_COLOR
	env.background_color = Color(0.02, 0.025, 0.035)
	env.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	env.ambient_light_color = Color(0.3, 0.4, 0.6)
	env.ambient_light_energy = 0.05
	env.tonemap_mode = Environment.TONE_MAPPER_AGX if _agx else Environment.TONE_MAPPER_LINEAR
	var we := WorldEnvironment.new()
	we.environment = env
	_world.add_child(we)
	if _d.has("object"):
		_build_object()
		return
	if _d.has("blast"):
		_build_blast(env)
		return
	var p := load(PROFILES + _d.profile + ".tres") as AnyFireProfile
	_fire = AnyFire.new()
	_fire.profile = p
	_fire.mode = AnyFire.Mode.CARD if _d.has("card") else AnyFire.Mode.VOLUME
	_fire.seed = 7
	_fire.sparks_enabled = _d.has("sparks")
	_fire.shadow_enabled = false
	for k: String in _d.get("props", {}):
		_fire.set(k, _d.props[k])
	var s := _fire.size
	var tall := p.volume_size.y * s
	var wide := maxf(p.volume_size.x, p.volume_size.z) * s
	var ground := MeshInstance3D.new()
	var plane := PlaneMesh.new()
	plane.size = Vector2.ONE * maxf(tall, wide) * 12.0
	ground.mesh = plane
	var m := StandardMaterial3D.new()
	m.albedo_color = Color(0.42, 0.37, 0.32)
	m.roughness = 1.0
	m.diffuse_mode = BaseMaterial3D.DIFFUSE_LAMBERT      # o difuso das outras engines
	ground.material_override = m
	_world.add_child(ground)
	ground.position.y = -p.volume_anchor.y * tall if not _fire.floor_enabled else _fire.floor_offset
	_cam = Camera3D.new()
	_cam.fov = 40.0
	_cam.near = 0.01
	_cam.far = 400.0
	_world.add_child(_cam)
	var middle := Vector3(0.0, (0.42 - p.volume_anchor.y) * tall, 0.0)
	if p.turns_with_node:
		middle = Vector3(0.0, 0.0, (0.5 - p.volume_anchor.z) * p.volume_size.z * s)
	var far := maxf(tall, wide) * 1.55
	_cam.look_at_from_position(middle + Vector3(0.62, 0.16, 0.77).normalized() * far, middle)
	AnyFireServer.wind = _vec(_d.get("wind", [0.0, 0.0, 0.0]))
	if _d.has("solids"):
		var c := AnyFireCollider.new()
		c.shape = AnyFireCollider.Shape.SPHERE
		c.radius = 0.16
		c.position = Vector3(0.25, 0.75, 0.0)
		_world.add_child(c)
		var b := AnyFireCollider.new()
		b.shape = AnyFireCollider.Shape.BOX
		b.size = Vector3(0.1, 0.8, 0.9)
		b.position = Vector3(0.55, 0.4, 0.1)
		b.rotation.y = 0.4
		_world.add_child(b)
	# cada caso começa do zero: o resultado não depende de quais vieram antes
	var server := AnyFireServer.get_instance(root)
	server.time = 0.0
	server._acc = 0.0
	server.view_step = 1.0
	if _d.has("prefab"):
		# o prefab inteiro, com o modelo e as brasas; o fogo é o dele
		var made := (load("res://addons/anyfire/prefabs/%s.tscn" % _d.prefab) as PackedScene).instantiate()
		_fire.free()
		_fire = made.get_node("Fire")
		_fire.mode = AnyFire.Mode.VOLUME
		_fire.seed = 7
		_fire.sparks_enabled = false
		_fire.shadow_enabled = false
		_fire.loop_sound = null
		_world.add_child(made)
		return
	_world.add_child(_fire)


## A explosão inteira, de dia: fluido, faíscas, terra, cacos, poeira, clarão, onda e marca no chão.
func _build_blast(env: Environment) -> void:
	env.background_color = Color(0.45, 0.55, 0.7)
	env.ambient_light_energy = 0.6
	var sun := DirectionalLight3D.new()
	sun.rotation_degrees = Vector3(-40, 35, 0)
	sun.light_energy = 1.2
	_world.add_child(sun)
	var ground := MeshInstance3D.new()
	var plane := PlaneMesh.new()
	plane.size = Vector2.ONE * 120.0
	ground.mesh = plane
	var m := StandardMaterial3D.new()
	m.albedo_color = Color(0.42, 0.37, 0.32)
	m.roughness = 1.0
	m.diffuse_mode = BaseMaterial3D.DIFFUSE_LAMBERT      # o difuso das outras engines
	ground.material_override = m
	_world.add_child(ground)
	var solid := StaticBody3D.new()
	var shape := CollisionShape3D.new()
	shape.shape = WorldBoundaryShape3D.new()
	solid.add_child(shape)
	_world.add_child(solid)
	_cam = Camera3D.new()
	_cam.fov = 45.0
	_cam.near = 0.05
	_cam.far = 400.0
	_world.add_child(_cam)
	var y: float = _d.blast
	_cam.look_at_from_position(Vector3(4.0, 2.2 + y * 0.6, 13.0), Vector3(0.0, 2.6 + y * 0.8, 0.0))
	AnyFireServer.wind = Vector3.ZERO
	_explosion = (load("res://addons/anyfire/prefabs/explosion.tscn") as PackedScene).instantiate()
	_explosion.autoplay = false
	_explosion.ground_fires = 0
	_explosion.get_node("Sound").free()
	_explosion.position = Vector3(0.0, y, 0.0)
	_world.add_child(_explosion)
	_fire = _explosion.fire
	_fire.seed = 7
	_fire.sparks_enabled = false
	_fire.shadow_enabled = false


## (o chão só responde ao raio depois de um quadro de física)
func _detonate() -> void:
	var server := AnyFireServer.get_instance(root)
	server.time = 0.0
	server._acc = 0.0
	server.view_step = 1.0
	_explosion.explode()
	for m in _explosion._blast_parts._mats:
		m.set_shader_parameter("seed", 0.42)
	if _explosion._marked:
		var t := _explosion.mark.global_transform
		_explosion.mark.global_transform = Transform3D(Basis.from_scale(t.basis.get_scale()), t.origin)


## Um objeto que queima, de dia, para se ver o carvão.
func _build_object() -> void:
	var sun := DirectionalLight3D.new()
	sun.rotation_degrees = Vector3(-40, 35, 0)
	sun.light_energy = 1.2
	_world.add_child(sun)
	var thing := (load("res://scenes/anyfire/objetos/%s.tscn" % _d.object) as PackedScene).instantiate() as Node3D
	_burnable = thing.get_node("Queima")
	_burnable._seed = 0.37
	_burnable._look = 100000         # sem procurar outros fogos: só ele queima
	_burnable.loop_sound = null
	_world.add_child(thing)
	_burnable.build()
	var box := _burnable.world_aabb()
	var ground := MeshInstance3D.new()
	var plane := PlaneMesh.new()
	plane.size = Vector2.ONE * box.get_longest_axis_size() * 12.0
	ground.mesh = plane
	var m := StandardMaterial3D.new()
	m.albedo_color = Color(0.42, 0.37, 0.32)
	m.roughness = 1.0
	m.diffuse_mode = BaseMaterial3D.DIFFUSE_LAMBERT      # o difuso das outras engines
	ground.material_override = m
	_world.add_child(ground)
	_cam = Camera3D.new()
	_cam.fov = 40.0
	_cam.near = 0.01
	_cam.far = 400.0
	_world.add_child(_cam)
	var middle := box.get_center()
	_cam.look_at_from_position(middle + Vector3(0.35, 0.2, 0.9).normalized() * box.size.length() * 1.7, middle)
	AnyFireServer.wind = Vector3.ZERO
	var server := AnyFireServer.get_instance(root)
	server.time = 0.0
	server._acc = 0.0
	server.view_step = 1.0
	_burnable.ignite(_vec(_d.at), _d.radius)
	_fire = _burnable.fire
	_fire.seed = 7
	_fire.sparks_enabled = false
	_fire.shadow_enabled = false


func _vec(a: Array) -> Vector3:
	return Vector3(a[0], a[1], a[2])


## Onde o fogo está no quadro k.
func _place(k: int) -> Vector3:
	var t := k / 60.0
	match _d.get("move", ""):
		"swing": return Vector3(sin(t * 5.0) * 0.45, sin(t * 7.3) * 0.12, cos(t * 3.1) * 0.2 - 0.2)
		"fly": return Vector3(0.0, 0.0, -t * 9.0)
	return Vector3.ZERO


func _frame() -> void:
	if _world == null:
		_next()
		return
	if _d.has("sparks") and _fire._sparks != null and not _fire._sparks.use_fixed_seed:
		_fire._sparks.use_fixed_seed = true
		_fire._sparks.seed = 5
	if _explosion != null and _explosion._clock < 0.0:
		if Engine.get_process_frames() - _start == 3:
			_detonate()
		return
	if _explosion != null:
		var shot := roundi(_explosion._clock * 60.0)
		if (_d.shots as Array).has(shot):
			DirAccess.make_dir_recursive_absolute(_out.path_join(_case))
			root.get_texture().get_image().save_png(_out.path_join("%s/godot_%d.png" % [_case, shot]))
	_collect()
	if _world == null:
		return
	if Engine.get_process_frames() - _start > 600:
		push_error("caso %s: o fogo não andou" % _case)
		_failed += 1
		_next()
		return
	if _d.has("move"):
		# o quadro que vai ser simulado agora
		var k := Engine.get_process_frames() - _start
		var at := _place(k)
		_cam.position += at - _fire.position
		_fire.position = at


## O que o passo anterior gravou na GPU.
func _collect() -> void:
	var rd := RenderingServer.get_rendering_device()
	var server := AnyFireServer.get_instance(_fire)
	# (antes de ler qualquer buffer: a leitura zera as marcas de tempo)
	var mark := "anyfire:cards" if _d.has("card") else "anyfire:volume"
	var spent := -1.0
	for i in rd.get_captured_timestamps_count() - 1:
		if rd.get_captured_timestamp_name(i) == mark:
			spent = (rd.get_captured_timestamp_gpu_time(i + 1) - rd.get_captured_timestamp_gpu_time(i)) / 1e6
	var bytes := PackedByteArray()
	var frame := Engine.get_process_frames() - _start
	if _burnable != null:
		if _burnable._gpu.is_empty():
			return
		var b := rd.buffer_get_data(_burnable._gpu.params)
		var bt := b.decode_float(16 + 4)
		if bt != _burn_last and b.decode_float(16) > 0.0:
			_burn_last = bt
			_burn.append_array(b)
			_burn_frames.append(frame)
			_burn_log.append([_burnable.burning, _burnable.consumed])
	if _d.has("card"):
		if _fire._card < 0 or server.cards == null or not server.cards._params.is_valid():
			return
		bytes = rd.buffer_get_data(server.cards._params, _fire._card * AnyFireCards.CARD_FLOATS * 4, AnyFireCards.CARD_FLOATS * 4)
	else:
		var v: AnyFireVolume = _fire._volume
		if v == null or not v.ready:
			return
		bytes = rd.buffer_get_data(v._params)
	var t := bytes.decode_float(16 + 4)
	if t == _last or bytes.decode_float(16) == 0.0:
		return
	if _n == 0:
		_t0 = t
		_fire_from = frame
	_last = t
	_n += 1
	_params.append_array(bytes)
	_track.append([_fire.position.x, _fire.position.y, _fire.position.z])
	if spent > 0.0:
		_ms.append(spent)
	if _n == EARLY:
		_early = _gas(rd, server)
	if _n >= (_steps if _steps > 0 else int(_d.steps)):
		_save_case(rd, server, bytes.size())
		_next()


## O gás inteiro: do cartão, só a camada dele.
func _gas(rd: RenderingDevice, server: AnyFireServer) -> PackedByteArray:
	if _d.has("card"):
		return rd.texture_get_data(server.cards._tex.gas, _fire._card)
	return rd.texture_get_data(_fire._volume._gas, 0)


func _save_case(rd: RenderingDevice, server: AnyFireServer, param_bytes: int) -> void:
	var dir := _out.path_join(_case)
	DirAccess.make_dir_recursive_absolute(dir)
	root.get_texture().get_image().save_png(dir.path_join("godot.png"))
	_save(dir, "params.bin", _params)
	_save(dir, "gas.bin", _gas(rd, server))
	if not _early.is_empty():
		_save(dir, "gas_early.bin", _early)
	var info := {"case": _case, "profile": _d.get("profile", "explosion" if _explosion != null else "burning_object"), "blast": _d.get("blast", -1.0), "shots": _d.get("shots", []), "steps": _n, "early": EARLY if not _early.is_empty() else 0, "param_bytes": param_bytes, "t0": _t0, "seed": 7, "card": _d.has("card"), "prefab": _d.get("prefab", ""), "sparks": _d.has("sparks"),
		"props": _d.get("props", {}), "wind": _d.get("wind", [0.0, 0.0, 0.0]), "solids": _d.has("solids"), "track": _track,
		"view": [root.size.x, root.size.y], "camera": {"position": _list(_cam.position), "fov": _cam.fov, "near": _cam.near, "far": _cam.far,
			"basis": [_list(_cam.basis.x), _list(_cam.basis.y), _list(_cam.basis.z)]}}
	for n in _world.get_children():
		if n is MeshInstance3D:
			info["ground"] = {"y": n.position.y, "size": (n.mesh as PlaneMesh).size.x}
	if _burnable != null:
		_save(dir, "surface.bin", _burnable._surface)
		_save(dir, "burn_params.bin", _burn)
		_save(dir, "burn_field.bin", rd.texture_get_data(_burnable._gpu.field, 0))
		var c := _burnable._cells
		info["burn"] = {"object": _d.object, "at": _d.at, "radius": _d.radius, "seed": _burnable._seed, "cells": [c.x, c.y, c.z], "cell": _burnable._cell,
			"box": [_list(_burnable._box.position), _list(_burnable._box.size)], "frames": _burn_frames, "fire_from": _fire_from, "log": _burn_log}
	if _d.has("card"):
		info["cells"] = [server.cards.res.x, server.cards.res.y]
		info["iterations"] = AnyFireServer.PRESSURE_SWEEPS[AnyFireServer.quality] + 2
		info["layer"] = _fire._card
	else:
		var v: AnyFireVolume = _fire._volume
		info["cells"] = [v.cells.x, v.cells.y, v.cells.z]
		info["iterations"] = AnyFireServer.PRESSURE_SWEEPS[AnyFireServer.quality]
	var ramp := _fire.profile.lut().get_image()
	ramp.convert(Image.FORMAT_RGBAF)
	_save(dir, "ramp.bin", ramp.get_data())
	info["material"] = _material()
	var lights := []
	for l: OmniLight3D in _fire._lights:
		var c := l.light_color.srgb_to_linear()
		lights.append({"position": _list(l.global_position), "energy": l.light_energy, "color": [c.r, c.g, c.b], "range": l.omni_range, "decay": l.omni_attenuation})
	info["lights"] = lights
	info["emission"] = _fire.emission()
	_ms = _ms.slice(_ms.size() / 2)
	_ms.sort()
	info["gpu_ms"] = _ms[_ms.size() / 2] if not _ms.is_empty() else -1.0
	var f := FileAccess.open(dir.path_join("info.json"), FileAccess.WRITE)
	f.store_string(JSON.stringify(info, "\t"))
	f.close()
	print("CASO %s: %d passos, %s células, %.2f ms por passo" % [_case, _n, info.cells, info.gpu_ms])


## O que o material do desenho recebeu, com os valores padrão do shader onde ninguém escreveu.
func _material() -> Dictionary:
	var m: ShaderMaterial = _fire._quad.material_override if _d.has("card") else _fire._box_material
	var out := {}
	for u: Dictionary in m.shader.get_shader_uniform_list():
		var x: Variant = m.get_shader_parameter(u.name)
		if x == null:
			x = RenderingServer.shader_get_parameter_default(m.shader.get_rid(), u.name)
		if x is Vector3:
			out[u.name] = _list(x)
		elif x is Color:
			var l: Color = (x as Color).srgb_to_linear()
			out[u.name] = [l.r, l.g, l.b]
		elif x is float or x is int or x is bool:
			out[u.name] = x
	return out


func _list(v: Vector3) -> Array:
	return [v.x, v.y, v.z]


func _save(dir: String, file: String, b: PackedByteArray) -> void:
	var f := FileAccess.open(dir.path_join(file), FileAccess.WRITE)
	f.store_buffer(b)
	f.close()
