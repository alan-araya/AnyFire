extends SceneTree
## Grava em ../shared/ o que as outras engines leem do AnyFire, em JSON:
##   nodes.json      os nós do addon: propriedades, valores padrão, faixas, sinais e funções
##   profiles.json   os perfis (só o que cada um muda em relação ao padrão)
##   prefabs.json    os prefabs do addon, como árvores de nós
##   scenes.json     as cenas de exemplo e os objetos que queimam, no mesmo formato
##   sources.json    o resumo (SHA-256) de cada arquivo lido, para o teste acusar o que ficou velho
##
##   godot --headless --path . --script tools/cross/exportar.gd
##
## Os nomes e as unidades são os do Godot: metros, segundos, Y para cima, frente em -Z, cores em sRGB.
## Quem lê converte. O leitor do three.js está em web/anyfire/src/three/build.ts.

const ADDON := "res://addons/anyfire/"
const NODES: Array[String] = ["anyfire", "anyfire_burnable", "anyfire_explosion", "anyfire_projectile", "anyfire_explosive_barrel",
	"anyfire_collider", "anyfire_wind", "anyfire_embers"]
const OBJECTS := "res://scenes/anyfire/objetos/"
const SCENES := "res://scenes/anyfire/"

var _out := ""
var _read := {}


func _initialize() -> void:
	_out = ProjectSettings.globalize_path("res://").path_join("../shared").simplify_path()
	DirAccess.make_dir_recursive_absolute(_out)
	var nodes := {}
	for n in NODES:
		var s := load(ADDON + "src/" + n + ".gd") as GDScript
		nodes[String(s.get_global_name())] = _class(s)
	nodes["AnyFireServer"] = _server()
	_save("nodes.json", nodes)
	var profile := load(ADDON + "src/anyfire_profile.gd") as GDScript
	var fields: Dictionary = _class(profile)
	fields.erase("signals")
	var list := {}
	for f in _files(ADDON + "profiles/", ".tres"):
		list[f.get_basename()] = _profile(load(ADDON + "profiles/" + f), fields.properties)
	_save("profiles.json", {"doc": fields.doc, "properties": fields.properties, "profiles": list})
	var prefabs := {}
	for f in _files(ADDON + "prefabs/", ".tscn"):
		prefabs[f.get_basename()] = _scene(ADDON + "prefabs/" + f)
	_save("prefabs.json", prefabs)
	var objects := {}
	for f in _files(OBJECTS, ".tscn"):
		objects[f.get_basename()] = _scene(OBJECTS + f)
	var scenes := {}
	for f in _files(SCENES, ".tscn"):
		scenes[f.get_basename()] = _scene(SCENES + f)
	_save("scenes.json", {"objects": objects, "scenes": scenes})
	_save("sources.json", _read)
	print("EXPORTADO: %d nós, %d perfis, %d prefabs, %d objetos, %d cenas em %s" % [nodes.size(), list.size(), prefabs.size(), objects.size(), scenes.size(), _out])
	quit()


func _files(dir: String, ending: String) -> PackedStringArray:
	var out := PackedStringArray()
	for f in DirAccess.get_files_at(dir):
		if f.ends_with(ending):
			out.append(f)
	out.sort()
	return out


## Toda fonte lida entra em sources.json. As quebras de linha não contam (o git pode trocá-las).
func _source(path: String) -> String:
	var text := FileAccess.get_file_as_string(path).replace("\r", "")
	_read[path.trim_prefix("res://")] = text.sha256_text()
	return text


# ---- os nós ---------------------------------------------------------------------------------------

func _class(s: GDScript) -> Dictionary:
	var docs := _docs(_source(s.resource_path))
	var props := {}
	var group := ""
	for p: Dictionary in s.get_script_property_list():
		if p.usage & PROPERTY_USAGE_GROUP:
			group = p.name
			continue
		if not (p.usage & PROPERTY_USAGE_EDITOR) or p.usage & (PROPERTY_USAGE_CATEGORY | PROPERTY_USAGE_SUBGROUP):
			continue
		var d := {"type": _type(p)}
		var value: Variant = s.get_property_default_value(p.name)
		if value is Resource or value == null:
			d["default"] = _value(value) if value != null else null
		else:
			d["default"] = _value(value)
		if p.hint == PROPERTY_HINT_ENUM:
			d.type = "enum"
			var names := []
			for e: String in String(p.hint_string).split(","):
				names.append(e.split(":")[0].to_upper())
			d["options"] = names
		elif p.hint == PROPERTY_HINT_RANGE:
			var r := String(p.hint_string).split(",")
			d["range"] = [float(r[0]), float(r[1]), float(r[2]) if r.size() > 2 and r[2].is_valid_float() else (1.0 if p.type == TYPE_INT else 0.01)]
		if group != "":
			d["group"] = group
		d["doc"] = docs.get("var " + p.name, "")
		props[p.name] = d
	var signals := {}
	for p: Dictionary in s.get_script_signal_list():
		var a := []
		for x: Dictionary in p.args:
			a.append(x.name)
		signals[p.name] = {"args": a, "doc": docs.get("signal " + p.name, "")}
	var methods := {}
	for p: Dictionary in s.get_script_method_list():
		if not docs.has("func " + p.name) or String(p.name).begins_with("_") or methods.has(p.name):
			continue
		var a := []
		for x: Dictionary in p.args:
			a.append(x.name)
		methods[p.name] = {"args": a, "doc": docs["func " + p.name]}
	return {"doc": docs.get("class", ""), "properties": props, "signals": signals, "methods": methods}


## O servidor não tem propriedades no inspetor: os ajustes dele são variáveis estáticas.
func _server() -> Dictionary:
	var path := ADDON + "src/anyfire_server.gd"
	var docs := _docs(_source(path))
	var props := {}
	var s := load(path) as GDScript
	for k: String in docs:
		if k.begins_with("var ") and docs[k] != "":
			var name := k.substr(4)
			var v: Variant = s.get(name)
			if v != null and not v is Object:
				props[name] = {"type": _type({"type": typeof(v), "class_name": &"", "hint": 0, "hint_string": ""}), "default": _value(v), "doc": docs[k]}
	return {"doc": docs.get("class", ""), "properties": props, "signals": {}, "methods": {}}


func _type(p: Dictionary) -> String:
	match p.type:
		TYPE_BOOL: return "bool"
		TYPE_INT: return "int"
		TYPE_FLOAT: return "float"
		TYPE_VECTOR2: return "vec2"
		TYPE_VECTOR3: return "vec3"
		TYPE_COLOR: return "color"
		TYPE_STRING, TYPE_STRING_NAME: return "string"
		TYPE_PACKED_STRING_ARRAY: return "strings"
		TYPE_ARRAY: return "nodes"
		TYPE_OBJECT:
			match String(p.hint_string if p.hint_string != "" else p["class_name"]):
				"AnyFireProfile": return "profile"
				"AudioStream": return "sound"
				"PackedScene": return "prefab"
				"Gradient": return "gradient"
			return "node"
	return type_string(p.type)


## Os comentários ## que vêm logo antes de cada variável, sinal, função e da classe.
func _docs(text: String) -> Dictionary:
	var out := {}
	var hold := PackedStringArray()
	var pattern := RegEx.create_from_string("^(?:@export\\S*(?:\\([^)]*\\))?\\s+)?(?:static\\s+)?(var|signal|func)\\s+(\\w+)")
	var after_class := false
	for line in text.split("\n"):
		if line.begins_with("##"):
			hold.append(line.trim_prefix("##").trim_prefix(" "))
			continue
		if line.begins_with("extends ") or line.begins_with("class_name "):
			after_class = true
			hold.clear()
			continue
		if after_class and not hold.is_empty():
			out["class"] = "\n".join(hold).strip_edges()
			after_class = false
			hold.clear()
		var m := pattern.search(line)
		if m != null:
			# (a primeira frase de um grupo de variáveis vale só para a primeira)
			out[m.get_string(1) + " " + m.get_string(2)] = " ".join(hold).strip_edges()
		if not line.begins_with("@export") or m != null:
			hold.clear()
	return out


# ---- os perfis ------------------------------------------------------------------------------------

func _profile(p: AnyFireProfile, fields: Dictionary) -> Dictionary:
	_source(p.resource_path)
	var out := {}
	for k: String in fields:
		var v: Variant = _value(p.get(k))
		if fields[k].type == "enum":
			v = fields[k].options[v]
			if v == fields[k].options[fields[k].default]:
				continue
		elif JSON.stringify(v) == JSON.stringify(fields[k].default):
			continue
		out[k] = v
	return out


# ---- prefabs e cenas ------------------------------------------------------------------------------

func _scene(path: String) -> Dictionary:
	_source(path)
	var s := (load(path) as PackedScene).get_state()
	var by_path := {}
	var top := {}
	for i in s.get_node_count():
		var d := {"name": String(s.get_node_name(i))}
		var inst := s.get_node_instance(i)
		if inst != null:
			var file := inst.resource_path
			if file.begins_with(ADDON + "prefabs/"):
				d["prefab"] = file.get_file().get_basename()
			elif file.begins_with(OBJECTS):
				d["object"] = file.get_file().get_basename()
			else:
				d["model"] = _path(file)
		elif s.get_node_type(i) != &"":
			d["type"] = String(s.get_node_type(i))
		# (sem tipo nem instância: a cena muda um nó que veio de dentro de uma instância)
		var props := {}
		for k in s.get_node_property_count(i):
			var key := String(s.get_node_property_name(i, k))
			var v: Variant = s.get_node_property_value(i, k)
			if key == "script":
				d["type"] = String((v as Script).get_global_name()) if (v as Script).get_global_name() != &"" else (v as Script).resource_path.get_file().get_basename()
			elif key == "transform":
				d.merge(_transform(v))
			elif key.begins_with("metadata/"):
				if not d.has("meta"):
					d["meta"] = {}
				d.meta[key.trim_prefix("metadata/")] = _value(v)
			else:
				props[key] = _value(v)
		if not props.is_empty():
			d["props"] = props
		var at := String(s.get_node_path(i))
		by_path[at] = d
		if i == 0:
			top = d
			continue
		var parent := String(s.get_node_path(i, true))
		if by_path.has(parent):
			if not by_path[parent].has("children"):
				by_path[parent]["children"] = []
			by_path[parent].children.append(d)
		else:
			# dentro de uma instância: guarda o caminho inteiro
			d["path"] = at.trim_prefix("./")
			if not top.has("inside"):
				top["inside"] = []
			top.inside.append(d)
	return top


func _transform(t: Transform3D) -> Dictionary:
	var out := {}
	if not t.origin.is_zero_approx():
		out["position"] = _value(t.origin)
	var size := t.basis.get_scale()
	var turn := t.basis.orthonormalized()
	if t.basis.determinant() < 0.0 or not (turn.scaled_local(size)).is_equal_approx(t.basis):
		# espelhada ou torta: as três colunas
		out["basis"] = [_value(t.basis.x), _value(t.basis.y), _value(t.basis.z)]
		return out
	var q := turn.get_rotation_quaternion()
	if not q.is_equal_approx(Quaternion.IDENTITY):
		out["quaternion"] = [q.x, q.y, q.z, q.w]
	if not size.is_equal_approx(Vector3.ONE):
		out["scale"] = _value(size)
	return out


func _path(p: String) -> String:
	return p.trim_prefix("res://")


func _value(v: Variant) -> Variant:
	if v is Vector2:
		return [v.x, v.y]
	if v is Vector3:
		return [v.x, v.y, v.z]
	if v is Color:
		return [v.r, v.g, v.b] if is_equal_approx(v.a, 1.0) else [v.r, v.g, v.b, v.a]
	if v is NodePath or v is StringName:
		return String(v)
	if v is PackedStringArray or v is PackedFloat32Array:
		return Array(v)
	if v is PackedColorArray or v is Array:
		var a := []
		for x: Variant in v:
			a.append(_value(x))
		return a
	if v is Transform3D:
		return _transform(v)
	if v is Resource:
		return _resource(v)
	return v


func _resource(r: Resource) -> Variant:
	var path := r.resource_path
	if r is AnyFireProfile:
		return path.get_file().get_basename()
	if r is AudioStream and path.begins_with(ADDON + "sounds/"):
		return path.get_file().get_basename()
	if r is PackedScene:
		return path.get_file().get_basename() if path.begins_with(ADDON + "prefabs/") or path.begins_with(ADDON + "props/") else _path(path)
	if r is Texture2D or r is Shader or r is Script:
		return _path(path)
	if path.ends_with(".tres"):
		_source(path)
	var out := {"type": r.get_class()}
	var names := {}
	for p: Dictionary in r.get_property_list():
		if not (p.usage & PROPERTY_USAGE_STORAGE) or p.name in ["resource_name", "resource_path", "resource_local_to_scene", "script"]:
			continue
		names[p.name] = true
		var v: Variant = r.get(p.name)
		var usual: Variant = ClassDB.class_get_property_default_value(r.get_class(), p.name)
		if v == null or v == usual or (usual is float and is_equal_approx(v, usual)):
			continue
		if p.name == "render_priority" and v == 0:
			continue
		out[p.name] = _value(v)
	return out


# ---- JSON -------------------------------------------------------------------------------------------

func _save(file: String, data: Variant) -> void:
	var f := FileAccess.open(_out.path_join(file), FileAccess.WRITE)
	f.store_string(_json(data, "") + "\n")
	f.close()


## Como o JSON.stringify, mas sem o ruído dos números de 32 bits (0.0680000036954880 vira 0.068) e com
## as listas curtas numa linha só.
func _json(v: Variant, pad: String) -> String:
	if v is Dictionary:
		if v.is_empty():
			return "{}"
		var a := PackedStringArray()
		for k: Variant in v:
			a.append(pad + "\t" + JSON.stringify(str(k)) + ": " + _json(v[k], pad + "\t"))
		return "{\n" + ",\n".join(a) + "\n" + pad + "}"
	if v is Array:
		var simple := true
		for x: Variant in v:
			simple = simple and not (x is Dictionary or x is Array)
		var a := PackedStringArray()
		for x: Variant in v:
			a.append(_json(x, pad + "\t"))
		if simple:
			return "[" + ", ".join(a) + "]"
		return "[\n" + pad + "\t" + (",\n" + pad + "\t").join(a) + "\n" + pad + "]"
	if v is float:
		if is_inf(v) or is_nan(v):
			return "null"
		var t := String.num(v, 6 if absf(v) < 1000.0 else 3)
		return "0" if t == "-0" else t
	return JSON.stringify(v)
