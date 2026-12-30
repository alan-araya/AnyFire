# shared

What the engines have in common, in JSON. Everything here comes out of the Godot addon, which is the source: change the
`.tres`, the `.tscn` or the script there, then run `npm run generate` in [`web/`](../web). Do not edit these files by hand.

| file | contents |
|---|---|
| `nodes.json` | every node: properties with type, default, range and help text, signals and methods |
| `profiles.json` | the fourteen fires: what each one changes in the defaults |
| `prefabs.json` | the prefabs, as trees of nodes |
| `scenes.json` | the nine example scenes and the objects that burn in them, in the same format |
| `sources.json` | a hash of each file they were made from, so that a test can tell when they are out of date |

Names and units are those of Godot: metres, seconds, Y up, -Z forward, colours in sRGB. Properties equal to the engine's
default are left out. Rotations are quaternions (x, y, z, w).

The physics is not here: it is the GLSL in [`godot/addons/anyfire/shaders/compute`](../godot/addons/anyfire/shaders/compute),
which each engine converts to its own language.
