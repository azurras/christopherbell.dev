# Survive actor art

- Vendored Three.js `0.169.0` ES module (`static/js/vendor/three.module.min.js`), released under the MIT license (`static/js/vendor/three-MIT.txt`). SHA-256: `F7CEE3C7533449A1505CC12CB5128B89E3D4FD3D7EA62B05F9F5464A217472EE`.
- Vendored Three.js `0.169.0` `GLTFLoader.js` (`static/js/vendor/GLTFLoader.js`, SHA-256: `FC8D3A207D3120C98C99A29CA29043DF5561BFECEA94817C6C8EA92EDE14EAE9`) and `BufferGeometryUtils.js` (`static/js/vendor/BufferGeometryUtils.js`, SHA-256: `B9EA77EF3AACBF82D386C33311067E6EA4A3AAC4190B32E001BDD11D063FB6AE`), MIT license.
- Project-authored Blender `5.3.1` West Ronfaure `.glb` scenery models and painted diffuse/normal textures under `static/images/survive/ronfaure/`:
  - `ronfaure-pine.glb`: `E72E0F37E1805810D6A348E347CBACA74CB65A76B5C64C75E2053353D3796D12`
  - `ronfaure-oak.glb`: `C5CBC1B0FD6012C059948F0F01FA1C8AD411E274A13D853424692A3693F604E7`
  - `north-gate.glb`: `EEBC4F44E6D09C1E8E7EA6510644DB31499D6B0E9FEF14C8760D79A7119F4F13`
  - `waystation.glb`: `31BB1E0FE6CABBE36D8CAAA1BC4DC4998CDBED571F280C977F47486C74F886DF`
  - `creek-bridge.glb`: `40ADA86BCC33265CF52D6B9ADCE2DAD2DC62F0DC50E691CC7559CF9156AC9496`
  - `mossy-boulder.glb`: `820B00D9B35EB7540E3E600EFAE3F9610229C2DEB404F5F1DB3E6595958FFA27`
  - `ruined-pillar.glb`: `2F9A524F3E4402C52ED67578812DAE792C18E68B954B35CB5E224E9D8A7EAD96`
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
