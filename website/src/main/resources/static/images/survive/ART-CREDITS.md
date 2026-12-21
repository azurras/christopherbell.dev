# Survive actor art

- Vendored Three.js `0.169.0` ES module (`static/js/vendor/three.module.min.js`), released under the MIT license (`static/js/vendor/three-MIT.txt`). SHA-256: `F7CEE3C7533449A1505CC12CB5128B89E3D4FD3D7EA62B05F9F5464A217472EE`.
- Adventurer mesh, painted texture, and idle, walk, run and attack motions by
  Quaternius, released under CC0. [LowPoly RPG Characters](https://opengameart.org/content/lowpoly-rpg-characters)
- Boar mesh, painted hide texture and walk animation by Teh_Bucket, released
  under CC0. [Boar](https://opengameart.org/content/boar)
- Wolf mesh, painted markings, and idle and walk animations by tomek, used
  under CC0. [3D Wolf Animation](https://opengameart.org/content/3d-wolf-animation-for-game)
- Bear mesh and painted hide by Phelippeau Rudy, released under CC0. Survive
  recolors the hide and adds breathing and paw movement. [White Bear](https://lpc.opengameart.org/content/white-bear-low-poly)

Survive adapts the meshes to island scale, combines the textures into one atlas,
and adds tool gestures and hand attachment points to the adventurer. The atlas
places the wolf, adventurer, boar and bear in reading order with a six-pixel
gutter. The JSON stores triangle vertex indices, per-corner atlas UVs
in 32767ths and animation poses in millimetres.
Blender evaluates the source armatures offline. The browser refines the
adventurer's head and leg proportions once on load, then interpolates the
resulting vertex and hand positions. The keeper adds Survive's mantle and cap.
The adventurer's model-space lighting is baked on load across neighboring
surfaces, with distinct shading at sharp edges. Animation reuses those corner
colors and the existing geometry and texture atlas.
