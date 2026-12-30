# CLAUDE.md — AnyFire

Fogo simulado na GPU, em mais de uma engine. O repositório é `alan-araya/AnyFire` (até dezembro de 2026,
`game.godot-fire-simulation`; os links antigos redirecionam), com a branch principal `master`. A pasta local
(`GodotFireDemo`) continua com o nome antigo.

## Pastas

| pasta | o que tem | regras próprias |
|---|---|---|
| `godot/` | o projeto Godot 4.8: o addon (`godot/addons/anyfire`), as nove cenas de exemplo, a Dracarys e o corredor | [`godot/CLAUDE.md`](godot/CLAUDE.md): leia antes de mexer lá |
| `web/` | a versão para three.js: o pacote npm (`web/anyfire`), o site de exemplos e as provas de que ela é igual à do Godot | [`web/CLAUDE.md`](web/CLAUDE.md): leia antes de mexer lá |
| `shared/` | o que o Godot exporta para as outras engines, em JSON. Não se edita: sai de `npm run generate`, em `web/` | |
| `docs/` | a documentação de todas as versões, as figuras e o devblog (interno, em português) | |

**Mudou o addon do Godot (kernel, shader, perfil, prefab, propriedade de um nó)?** Rode em `web/`: `npm run generate` e, se mexeu na física
ou na lógica, `npm run parity` e `npm run logic`. Sem isso as duas versões deixam de ser a mesma, e o `npm run check` do GitHub falha.

Cada engine tem a sua pasta na raiz e não usa arquivo da pasta de outra em tempo de execução. Uma versão nova (Unreal, por
exemplo) entra ao lado das que já existem.

## Documentos

- `README.md` / `README.pt-BR.md` / `README.es.md`: o projeto. Mudou um, mude os três.
- `docs/fire-physics-behind.md` / `.pt-BR.md`: a simulação grande (Dracarys).
- `docs/PHYSICS.md` / `docs/FISICA.md`: as equações dela, com PDF gerado por `python docs/fisica/gerar_pdf.py`. Mudou o texto
  ou um link, refaça o PDF.
- `web/anyfire/README.md`: o manual do pacote. Os trechos de código dele são rodados por `npm run install-test`.
- `docs/devblog/`: cada etapa grande ganha uma entrada, com os prints intermediários.
- `ASSETS_LICENSES.md`: registre ali qualquer asset novo.

Código e comentários do que vai para a comunidade são em inglês. Exemplos, ferramentas e devblog, em português.
