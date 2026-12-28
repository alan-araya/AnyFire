// Compara as imagens de duas pastas gravadas pelo medir.gd (antes e depois de mexer num shader).
//   node web/tools/images.mjs <antes> <depois> [folha.png]
import { spawnSync } from 'node:child_process';
const code = `
import sys, os, numpy as np
from PIL import Image
a, b = sys.argv[1], sys.argv[2]
worst = 0
rows = []
for c in sorted(os.listdir(a)):
    p, q = os.path.join(a, c, "godot.png"), os.path.join(b, c, "godot.png")
    if not (os.path.exists(p) and os.path.exists(q)): continue
    x, y = (np.asarray(Image.open(f).convert("RGB")).astype(int) for f in (p, q))
    d = abs(x - y)
    worst = max(worst, d.max())
    rows.append((c, d.max(), d.mean(), (d.max(axis=2) > 2).mean() * 100))
for r in rows: print("%-18s maior %3d  media %.4f  pixels mudados %.2f%%" % r)
changed = [r[0] for r in rows if r[3] > 0]
# (a pressao e relaxada no lugar, entre grupos da GPU: duas execucoes iguais ja diferem de 1 ou 2 em 255)
print("IGUAIS" if not changed else "DIFERENTES: " + ", ".join(changed))
sys.exit(1 if changed else 0)
`;
const r = spawnSync('python', ['-X', 'utf8', '-c', code, ...process.argv.slice(2)], { stdio: 'inherit' });
process.exit(r.status ?? 1);
