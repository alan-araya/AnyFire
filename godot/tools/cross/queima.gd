extends SceneTree
## Queima inteira dos objetos de exemplo, em números, para as outras engines compararem: acende cada
## um no mesmo ponto e anota, a cada segundo, quanto dele está em chamas e quanto já foi consumido.
##
##   godot --path . --fixed-fps 60 --disable-vsync --script tools/cross/queima.gd -- <saida.json> [segundos]
##
## Quem compara é web/tools/burn.mjs.

## objeto: onde acende (em relação a ele) e com que raio
const OBJECTS := {
	"alvo": [Vector3(0.0, 0.6, 0.3), 0.3], "arvore": [Vector3(0.0, 1.6, 0.5), 0.5], "arvore_seca": [Vector3(0.0, 0.8, 0.4), 0.4],
	"caixote": [Vector3(0.0, 0.1, 0.6), 0.3], "caixote_pequeno": [Vector3(0.0, 0.1, 0.4), 0.25], "carroca": [Vector3(0.0, 0.7, 0.9), 0.35],
	"casa": [Vector3(-0.8, 0.9, 2.2), 0.5], "cerca": [Vector3(0.0, 0.3, 0.2), 0.3], "feno": [Vector3(0.0, 0.3, 1.2), 0.35], "lenha": [Vector3(0.0, 0.3, 0.6), 0.35]}
const GAP := 80.0

var _out := ""
var _seconds := 60
var _burnables := {}
var _log := {}
var _start := -1


func _initialize() -> void:
	var a := OS.get_cmdline_user_args()
	_out = a[0]
	if a.size() > 1:
		_seconds = int(a[1])
	process_frame.connect(_frame)


func _build() -> void:
	AnyFireServer.max_cells = 40000000
	AnyFireServer.max_shadows = 0
	var cam := Camera3D.new()
	root.add_child(cam)
	cam.position = Vector3(0, 400, 0)
	cam.rotation.x = -PI / 2
	var i := 0
	for o: String in OBJECTS:
		var thing := (load("res://scenes/anyfire/objetos/%s.tscn" % o) as PackedScene).instantiate() as Node3D
		var b: AnyFireBurnable = thing.get_node("Queima")
		b._seed = 0.37
		b.catches_fire = false
		b.loop_sound = null
		root.add_child(thing)
		thing.position.x = i * GAP
		b.build()
		b.ignite(thing.position + OBJECTS[o][0], OBJECTS[o][1])
		b.fire.seed = 7
		_burnables[o] = b
		_log[o] = []
		i += 1


func _frame() -> void:
	if _start < 0:
		_start = Engine.get_process_frames()
		_build()
		return
	var n := Engine.get_process_frames() - _start
	if n % 60 == 0:
		for o: String in _burnables:
			var b: AnyFireBurnable = _burnables[o]
			_log[o].append([snappedf(b.burning, 0.0001), snappedf(b.consumed, 0.0001)])
	if n >= _seconds * 60:
		var f := FileAccess.open(_out, FileAccess.WRITE)
		f.store_string(JSON.stringify(_log))
		f.close()
		quit()
