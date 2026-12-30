extends SceneTree
## Os perfis gravados pelo navegador (.tres) abrem no Godot com os mesmos valores? Compara os que têm
## o nome de um perfil do addon com ele, campo a campo, e grava todos de novo em <pasta>/godot, para o
## navegador ler de volta. Quem chama é web/tools/profiles.mjs.
##
##   godot --headless --path . --script tools/cross/perfis.gd -- <pasta>


func _initialize() -> void:
	var dir := OS.get_cmdline_user_args()[0]
	var failed := 0
	DirAccess.make_dir_recursive_absolute(dir + "/godot")
	for f in DirAccess.get_files_at(dir):
		if not f.ends_with(".tres"):
			continue
		var made := ResourceLoader.load(dir + "/" + f, "", ResourceLoader.CACHE_MODE_IGNORE) as AnyFireProfile
		if made == null:
			print("PERFIL %s não abriu" % f)
			failed += 1
			continue
		ResourceSaver.save(made, dir + "/godot/" + f)
		var own := "res://addons/anyfire/profiles/" + f
		if not ResourceLoader.exists(own):
			continue
		var gold := load(own) as AnyFireProfile
		for p in gold.get_property_list():
			if not (p.usage & PROPERTY_USAGE_SCRIPT_VARIABLE and p.usage & PROPERTY_USAGE_STORAGE):
				continue
			if not _same(gold.get(p.name), made.get(p.name)):
				print("PERFIL %s: %s é %s, devia ser %s" % [f, p.name, made.get(p.name), gold.get(p.name)])
				failed += 1
	print("PERFIS %d diferença(s)" % failed)
	quit(1 if failed > 0 else 0)


func _same(a: Variant, b: Variant) -> bool:
	if a is float:
		return absf(a - b) <= 1e-5 * maxf(absf(a), 1.0)
	if a is Vector3 or a is Vector2 or a is Color:
		return a.is_equal_approx(b)
	if a is Gradient:
		return b is Gradient and a.offsets == b.offsets and a.colors == b.colors
	return a == b
