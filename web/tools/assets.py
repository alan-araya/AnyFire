"""Prepara para a web os recursos que o Godot usa: texturas em WebP, sons em MP3 e os GLB apontando
para as texturas novas.

    python tools/assets.py              refaz o que mudou
    python tools/assets.py --tudo       refaz tudo

Do addon (props e sons) sai web/anyfire/assets, que vai no pacote npm. Do cenário das cenas de exemplo
(assets/models/anyfire e as texturas de chão e parede) sai web/examples/public/scenery. O resumo de
cada fonte fica em web/tools/assets.json: `npm run check` acusa o que ficou velho.

Precisa de Pillow, numpy e do ffmpeg.
"""
import hashlib
import io
import json
import os
import struct
import subprocess
import sys
import tempfile
import wave
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from PIL import Image

AQUI = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.dirname(AQUI)
GODOT = os.path.join(os.path.dirname(WEB), "godot")
PACOTE = os.path.join(WEB, "anyfire", "assets")
CENARIO = os.path.join(WEB, "examples", "public", "scenery")
RESUMO = os.path.join(AQUI, "assets.json")
VERSAO = 3             # mudou a receita? some um: tudo é refeito
FOLGA = 0.12           # segundos repetidos antes e depois de um som em laço (ver som())
# texturas grandes demais para a web: chão e parede repetem a cada dois metros
LADO = {"textures": 1024}


def caminhos():
    """(fonte no projeto Godot, destino)"""
    out = []
    for raiz, dirs, nomes in os.walk(os.path.join(GODOT, "addons/anyfire/props")):
        dirs.sort()
        for n in sorted(nomes):
            f = os.path.join(raiz, n)
            if n.endswith((".glb", ".jpg", ".png")):
                pasta = "models" if n not in ("puffs.png", "scorch.png") else "pictures"
                rel = os.path.relpath(f, os.path.join(GODOT, "addons/anyfire/props"))
                out.append((f, os.path.join(PACOTE, pasta, rel)))
    for n in sorted(os.listdir(os.path.join(GODOT, "addons/anyfire/sounds"))):
        if n.endswith(".wav"):
            out.append((os.path.join(GODOT, "addons/anyfire/sounds", n), os.path.join(PACOTE, "sounds", n)))
    for raiz, dirs, nomes in os.walk(os.path.join(GODOT, "assets/models/anyfire")):
        dirs[:] = sorted(d for d in dirs if d != "ref")
        for n in sorted(nomes):
            if n.endswith((".glb", ".jpg", ".png")):
                f = os.path.join(raiz, n)
                out.append((f, os.path.join(CENARIO, os.path.relpath(f, os.path.join(GODOT, "assets")))))
    for pasta, nomes in (("textures/anyfire", None), ("textures/corredor", ("parede_albedo.png", "parede_normal.png", "parede_orm.png"))):
        base = os.path.join(GODOT, "assets", pasta)
        for n in sorted(os.listdir(base)):
            if n.endswith(".png") and (nomes is None or n in nomes):
                out.append((os.path.join(base, n), os.path.join(CENARIO, pasta, n)))
    return [(os.path.normpath(a), os.path.normpath(b)) for a, b in out]


def preenche(im):
    """A cor escondida onde a imagem é transparente entra nos mipmaps e escurece a borda das folhas (o Godot
    conserta isso ao importar). Aqui ela vira a cor visível mais próxima."""
    a = np.asarray(im).astype(float)
    peso = (a[..., 3:] > 127).astype(float)
    niveis = [(a[..., :3] * peso, peso)]
    while max(niveis[-1][1].shape[:2]) > 1:
        def metade(x):
            x = np.pad(x, ((0, x.shape[0] % 2), (0, x.shape[1] % 2), (0, 0)), mode="edge")
            return (x[::2, ::2] + x[1::2, ::2] + x[::2, 1::2] + x[1::2, 1::2]) / 4
        niveis.append(tuple(metade(x) for x in niveis[-1]))
    cor = None
    for c, p in reversed(niveis):
        c = c / np.maximum(p, 1e-9)
        if cor is not None:
            c = np.where(p > 1e-3, c, cor.repeat(2, 0).repeat(2, 1)[:c.shape[0], :c.shape[1]])
        cor = c
    a[..., :3] = np.where(peso > 0, a[..., :3], cor)
    return Image.fromarray(a.round().clip(0, 255).astype(np.uint8), "RGBA")


def imagem(fonte, destino):
    im = Image.open(fonte)
    nome = os.path.basename(fonte)
    lado = next((v for k, v in LADO.items() if os.sep + k + os.sep in fonte), 0) or max(im.size)
    if "_orm" in nome and lado > 512:
        lado //= 2        # oclusão, rugosidade e metal mudam devagar: metade do lado não se nota
    if max(im.size) > lado:
        im = im.resize((round(im.width * lado / max(im.size)), round(im.height * lado / max(im.size))), Image.LANCZOS)
    alfa = im.mode in ("RGBA", "LA", "P")
    im = im.convert("RGBA" if alfa else "RGB")
    destino = os.path.splitext(destino)[0] + ".webp"
    os.makedirs(os.path.dirname(destino), exist_ok=True)
    if nome == "puffs.png":
        # não é cor: cada canal diz quanta luz chega de um lado
        im.save(destino, quality=92, method=6, exact=True)
    elif "_normal" in nome:
        im.save(destino, quality=80, method=6)
    else:
        (preenche(im) if alfa else im).save(destino, quality=82, method=6, exact=alfa)
    return destino


def modelo(fonte, destino):
    b = open(fonte, "rb").read()
    n = struct.unpack("<I", b[12:16])[0]
    j = json.loads(b[20:20 + n])
    resto = b[20 + n:]
    for i in j.get("images", []):
        i["uri"] = os.path.splitext(i["uri"])[0] + ".webp"
        i["mimeType"] = "image/webp"
    for t in j.get("textures", []):
        t["extensions"] = {"EXT_texture_webp": {"source": t.pop("source")}}
    if j.get("textures"):
        for k in ("extensionsUsed", "extensionsRequired"):
            j[k] = sorted(set(j.get(k, [])) | {"EXT_texture_webp"})
    texto = json.dumps(j, ensure_ascii=False, separators=(",", ":")).encode()
    texto += b" " * (-len(texto) % 4)
    os.makedirs(os.path.dirname(destino), exist_ok=True)
    with open(destino, "wb") as f:
        f.write(struct.pack("<4sII", b"glTF", 2, 12 + 8 + len(texto) + len(resto)))
        f.write(struct.pack("<I4s", len(texto), b"JSON"))
        f.write(texto + resto)
    return destino


def som(fonte, destino):
    """Em laço, o MP3 não pode começar nem acabar na emenda: o codificador atrasa o som uns 25 a 50 ms e a
    emenda estalaria. O arquivo leva um pedaço do fim antes e um do começo depois, e o navegador repete
    só o miolo: ele cai sempre em som contínuo, qualquer que seja o atraso."""
    destino = os.path.splitext(destino)[0] + ".mp3"
    os.makedirs(os.path.dirname(destino), exist_ok=True)
    w = wave.open(fonte)
    taxa, quadros = w.getframerate(), w.getnframes()
    dados = w.readframes(quadros)
    passo = w.getsampwidth() * w.getnchannels()
    laco = "_loop" in os.path.basename(fonte)
    if laco:
        k = int(FOLGA * taxa) * passo
        dados = dados[-k:] + dados + dados[:k]
    with tempfile.TemporaryDirectory() as tmp:
        t = os.path.join(tmp, "s.wav")
        with wave.open(t, "wb") as s:
            s.setparams(w.getparams()._replace(nframes=0))
            s.writeframes(dados)
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", t, "-c:a", "libmp3lame", "-q:a", "4", "-map_metadata", "-1", destino], check=True)
    return destino, {"seconds": round(quadros / taxa, 6), **({"loop": FOLGA} if laco else {})}


def main():
    tudo = "--tudo" in sys.argv
    antes = json.load(open(RESUMO, encoding="utf-8")) if os.path.exists(RESUMO) else {}
    velhos = antes.get("sources", {}) if antes.get("version") == VERSAO else {}
    sons = antes.get("sounds", {})
    fontes, feitos = {}, []

    def um(par):
        fonte, destino = par
        rel = os.path.relpath(fonte, GODOT).replace(os.sep, "/")
        h = hashlib.sha256(open(fonte, "rb").read()).hexdigest()
        ext = os.path.splitext(fonte)[1]
        novo = destino if ext == ".glb" else os.path.splitext(destino)[0] + (".mp3" if ext == ".wav" else ".webp")
        fontes[rel] = h
        if not tudo and velhos.get(rel) == h and os.path.exists(novo):
            return
        if ext == ".glb":
            modelo(fonte, destino)
        elif ext == ".wav":
            sons[os.path.splitext(os.path.basename(fonte))[0]] = som(fonte, destino)[1]
        else:
            imagem(fonte, destino)
        feitos.append(novo)

    pares = caminhos()
    with ThreadPoolExecutor(6) as p:
        list(p.map(um, pares))
    with open(RESUMO, "w", encoding="utf-8", newline="\n") as f:
        json.dump({"version": VERSAO, "sounds": dict(sorted(sons.items())), "sources": dict(sorted(fontes.items()))}, f, indent="\t")
        f.write("\n")
    total = lambda raiz: sum(os.path.getsize(os.path.join(d, n)) for d, _, ns in os.walk(raiz) for n in ns) / 1e6
    print(f"{len(feitos)} de {len(pares)} refeitos. Pacote: {total(PACOTE):.1f} MB. Cenário dos exemplos: {total(CENARIO):.1f} MB.")


main()
