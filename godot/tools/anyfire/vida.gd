extends SceneTree
## Teste das idas e vindas do AnyFire: tochas que dividiam a chama e deixam de ser iguais, luz, som e
## escala que mudam em plena chama, objeto que troca de pai. É a parte do web/tests/life.ts que também
## vale aqui. Imprime OK ou FALHOU por item e sai com código 1 se algo falhou.
##
##   godot --path . --fixed-fps 60 --disable-vsync --script tools/anyfire/vida.gd
##   (também com --rendering-method mobile e gl_compatibility)


func _initialize() -> void:
	root.add_child(Teste.new())


class Teste:
	extends Node3D

	const PROFILES := "res://addons/anyfire/profiles/"

	var _failed := 0
	var _count := 0

	func _ready() -> void:
		var cam := Camera3D.new()
		add_child(cam)
		cam.position = Vector3(0, 1.5, 6)
		var env := WorldEnvironment.new()
		env.environment = Environment.new()
		env.environment.background_mode = Environment.BG_COLOR
		add_child(env)
		AnyFireServer.prewarm(self, load(PROFILES + "torch.tres"))
		await _wait(0.1)
		for item: Callable in [_divididas, _sem_camada, _em_chamas, _explosoes, _colisores, _troca_de_pai]:
			await item.call()
		print("IDAS E VINDAS: %s" % ("%d falha(s) em %d" % [_failed, _count] if _failed else "tudo certo (%d itens)" % _count))
		get_tree().quit(1 if _failed else 0)

	func _check(what: String, ok: bool, note: Variant = "") -> void:
		_count += 1
		if not ok:
			_failed += 1
		print("%s  %s %s" % ["OK    " if ok else "FALHOU", what, "" if ok else str(note)])

	func _wait(seconds: float, each := Callable()) -> void:
		for i in roundi(seconds * 60.0):
			await get_tree().process_frame
			if each.is_valid():
				each.call(i)

	func _place(x: float) -> Node3D:
		var n := Node3D.new()
		n.position.x = x
		add_child(n)
		return n

	func _torches(n: int, z := 0.0) -> Array[AnyFire]:
		var out: Array[AnyFire] = []
		for i in n:
			var f := AnyFire.new()
			f.profile = load(PROFILES + "torch.tres")
			f.mode = AnyFire.Mode.CARD
			f.position = Vector3((i - (n - 1) * 0.5) * 0.7, 0.0, z)
			add_child(f)
			out.append(f)
		return out

	func _clear(list: Array[AnyFire]) -> void:
		for f in list:
			f.queue_free()
		await _wait(0.1)

	func _divididas() -> void:
		var server := AnyFireServer.get_instance(self)
		if server.fallback:
			return
		var cards := server.cards
		var list := _torches(12)
		await _wait(2.0)
		var guest: AnyFire = null
		var owner_: AnyFire = null
		for f in list:
			if not cards.is_owner(f._card, f):
				if guest == null:
					guest = f
			elif cards.slot(f._card).users.size() > 1:
				owner_ = f
		_check("tochas iguais e paradas dividem quatro chamas", cards.used() == 4 and guest != null and owner_ != null, cards.used())
		var over := []
		for f in list:
			f.finished.connect(func() -> void: over.append(f))
		var mates := cards.slot(owner_._card).users.filter(func(f: AnyFire) -> bool: return f != owner_ and f != guest)
		var level := mates.map(func(f: AnyFire) -> float: return f.emission())
		var was := guest.emission()
		guest.stop()
		owner_.stop()
		var seen := {"lowest": INF, "fading": 0.0}
		await _wait(5.0, func(i: int) -> void:
			for k in mates.size():
				seen.lowest = minf(seen.lowest, mates[k].emission() / level[k])
			if i == 3:
				seen.fading = guest.emission() / was)
		_check("stop() de uma delas: a chama morre aos poucos", seen.fading > 0.3 and seen.fading < 1.6, seen.fading)
		_check("stop() de uma delas: só ela acaba, e avisa", over.size() == 2 and over.has(guest) and over.has(owner_) and not guest.is_burning() and not owner_.is_burning(), over.size())
		_check("as que dividiam a chama nem percebem", mates.size() > 0 and seen.lowest > 0.35, seen.lowest)
		var rest := list.filter(func(f: AnyFire) -> bool: return f != guest and f != owner_)
		var dim: AnyFire = rest.filter(func(f: AnyFire) -> bool: return cards.slot(f._card).users.size() > 1)[0]
		var other: AnyFire = cards.slot(dim._card).users.filter(func(f: AnyFire) -> bool: return f != dim)[0]
		dim.intensity = 0.25
		await _wait(1.5)
		_check("intensidade de uma só: as outras seguem iguais", dim.emission() < other.emission() * 0.75 and cards.slot(dim._card).users.size() == 1, [dim.emission(), other.emission()])
		for f: AnyFire in rest:
			f.intensity = 0.6
		await _wait(0.5)
		var many := cards.used()
		for f: AnyFire in rest:
			f.emitting = false
		await _wait(5.0)
		_check("mudou em todas ao mesmo tempo: continuam dividindo", many <= 6, many)
		_check("apagadas todas juntas: todas acabam", over.size() == 12 and cards.used() == 0, over.size())
		await _clear(list)

	func _sem_camada() -> void:
		var server := AnyFireServer.get_instance(self)
		if server.fallback:
			return
		var was := AnyFireCards.max_cards
		AnyFireCards.max_cards = server.cards._slots.size()
		var list := _torches(server.cards._slots.size() + 6)
		for i in list.size() - 6:
			list[i].intensity = 0.5 + 0.01 * i      # uma camada para cada uma
			list[i].share_cards = false
		for i in range(list.size() - 6, list.size()):
			list[i].intensity = 0.5
		await _wait(1.0)
		var last: AnyFire = null
		for f in list:
			if f._card >= 0 and not server.cards.is_owner(f._card, f):
				last = f
		if last != null:
			last.stop()
			await _wait(1.5)
			_check("sem camada livre para se separar: apaga mesmo assim", not last.is_burning() and last.representation() == "asleep", [last.emission(), last.representation()])
		AnyFireCards.max_cards = was
		await _clear(list)

	func _em_chamas() -> void:
		var server := AnyFireServer.get_instance(self)
		var f := AnyFire.new()
		f.profile = load(PROFILES + "torch.tres")
		f.mode = AnyFire.Mode.VOLUME
		f.loop_sound = load("res://addons/anyfire/sounds/torch_loop.wav")
		var holder := _place(0.0)
		holder.add_child(f)
		await _wait(1.0)
		var lit := f.main_light() != null and f.main_light().light_energy > 0.01
		f.light_enabled = false
		await _wait(0.2)
		_check("light_enabled = false apaga a luz em plena chama", lit and f.main_light() == null and f.emission() > 0.0)
		f.light_enabled = true
		await _wait(0.5)
		_check("e light_enabled = true acende de novo", f.main_light() != null and f.main_light().light_energy > 0.01)
		var heard := f._player != null and f._player.playing
		f.loop_sound = null
		await _wait(0.1)
		_check("loop_sound = null cala o laço", heard and f._player == null)
		holder.scale = Vector3(1, 0, 1)
		await _wait(0.2)
		var none := f.emission() == 0.0
		holder.scale = Vector3.ONE
		await _wait(1.0)
		_check("achatado até sumir: não queima, e volta", none and f.emission() > 0.0 and is_finite(f.emission()), f.emission())
		if not server.fallback:
			var cells := f._cells
			var most := AnyFireServer.max_cells
			AnyFireServer.max_cells = 1000
			f.sparks_enabled = false
			await _wait(0.2)
			_check("mudar uma parte não refaz a grade de quem já queima", f._cells == cells and f.emission() > 0.0)
			AnyFireServer.max_cells = most
		holder.queue_free()
		await _wait(0.1)

	func _explosoes() -> void:
		var ended := []
		for life: float in [0.0, 0.2, 1.0]:
			var e := (load("res://addons/anyfire/prefabs/explosion.tscn") as PackedScene).instantiate() as AnyFireExplosion
			e.size = 0.3
			e.ground_fire_life = life
			e.scorch_life = 1.0
			e.position = Vector3(life * 3.0, 0.1, 0.0)
			e.sound = null
			e.finished.connect(func() -> void: ended.append(life))
			add_child(e)
		for i in 14:
			if ended.size() == 3:
				break
			await _wait(1.0)
		_check("fogo de chão de vida curta demais: a explosão acaba", ended.size() == 3, ended)

	func _colisores() -> void:
		var list := []
		for i in 9:
			var c := AnyFireCollider.new()
			c.radius = 0.1
			c.position = Vector3(cos(i) * 0.9, 0.5, sin(i) * 0.9) if i < 8 else Vector3(0, 0.5, 0)
			add_child(c)
			list.append(c)
		await _wait(0.05)
		var near := AnyFireServer.get_instance(self).colliders_near(Vector3(0, 0.5, 0), 1.0)
		_check("os 8 colisores mais próximos, não os 8 primeiros", near.size() == 8 and near.has(list[8]))
		for c: Node in list:
			c.queue_free()

	func _troca_de_pai() -> void:
		var crates: Array[Node3D] = []
		for i in 2:
			var n := _place(i * 3.0)
			var m := MeshInstance3D.new()
			m.mesh = BoxMesh.new()
			n.add_child(m)
			crates.append(n)
		var b := AnyFireBurnable.new()
		crates[0].add_child(b)
		await _wait(0.1)
		b.reparent(crates[1])
		await _wait(0.1)
		b.ignite_all()
		await _wait(1.0)
		_check("o nó posto em outro objeto queima esse outro", b.target == crates[1] and b.burning > 0.3, [b.target, b.burning])
		for c in crates:
			c.queue_free()
		await _wait(0.1)
