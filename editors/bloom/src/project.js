// Bloom's project (design: "Projektmappen", "Fingeravtryck"): what
// image/project.json holds and what is read back from one. The document's size,
// its layers in order (bottom first) with name, visibility, opacity and blend
// mode, which one is active, and for each layer the PNG file in layers/ that
// holds its pixels, with that file's fingerprint (size and SHA-256), so that a
// file changed or gone since the save is told, not taken in silence. No browser
// APIs; runs in the page and in node tests. Functions never change their input.
(function (root) {
  'use strict';

  // The page loads values.js, layers.js and batch.js first; in node they are fetched here.
  const Values = root.Values || require('./values.js');
  const Layers = root.Layers || require('./layers.js');
  const Batch = root.Batch || require('./batch.js');

  const KIND = 'kajiba-bloom';
  const VERSION = 1;
  const FOLDER = 'layers';
  const MAX_LAYERS = 1000;
  const MAX_SOURCE = 1000; // characters of the path the picture was opened from

  // The file each layer is saved in, in the layers' order: layers/<the
  // layer's name>.png, made safe as Save each layer makes it, never two alike
  // whatever their case (Windows takes Ada.png and ada.png for one file). The
  // layer that holds an opened picture is named after the picture's file, so its
  // file is too.
  function layerFiles(layers) {
    const used = new Set();
    return layers.map((layer) => FOLDER + '/' + Batch.name(String(layer.name) + '.x', '', 'png', used));
  }

  // Whether `name` is a layer file a project may point at: layers/<a safe name>.png,
  // one folder deep, nothing that leads elsewhere.
  function validFile(name) {
    if (typeof name !== 'string' || !name.startsWith(FOLDER + '/')) return false;
    const part = name.slice(FOLDER.length + 1);
    return /\.png$/.test(part) && Values.baseName(part) + '.png' === part;
  }

  // project.json for `doc` (see layers.js). `prints` is the fingerprint of each
  // layer's file, in the layers' order: { name, size, sha256 }. `name` is the
  // picture's name, `source` the file it was opened from (or null): the source
  // is not copied in, it stays untouched where it is (design).
  function build(doc, prints, name, source) {
    if (!doc || prints.length !== doc.layers.length) throw new Error('Every layer needs its file');
    return {
      kind: KIND,
      version: VERSION,
      name: String(name),
      source: typeof source === 'string' ? source : null,
      width: doc.width,
      height: doc.height,
      active: Math.max(0, Layers.indexOf(doc, doc.active)),
      layers: doc.layers.map((layer, i) => ({
        name: layer.name,
        visible: layer.visible,
        opacity: layer.opacity,
        blend: layer.blend,
        file: { name: prints[i].name, size: prints[i].size, sha256: prints[i].sha256 },
      })),
    };
  }

  const fail = (text) => { throw new Error(text); };

  // What a project.json says, checked and cleaned: { name, source, width,
  // height, active (an index into layers), layers: [{ name, visible, opacity,
  // blend, file: { name, size, sha256 } }] }. A value that is out of range is
  // put right (an opacity of 3 is 1, an unknown blend mode is Normal); what
  // cannot be put right throws an Error with a sentence for the status line.
  function read(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data) || data.kind !== KIND) fail('It is not a Bloom project');
    if (!(Number(data.version) >= 1)) fail('It has no version a Bloom project has');
    if (Number(data.version) > VERSION) fail('It was saved by a newer Bloom');
    if (!Layers.validSize(data.width, data.height)) fail('Its size is not one a picture can have (1 to ' + Layers.MAX_SIDE + ' pixels a side)');
    const list = data.layers;
    if (!Array.isArray(list) || !list.length) fail('It has no layers');
    if (list.length > MAX_LAYERS) fail('It has more than ' + MAX_LAYERS + ' layers');
    const layers = list.map((layer, i) => {
      const at = 'Layer ' + (i + 1);
      if (!layer || typeof layer !== 'object') fail(at + ' is not a layer');
      const file = layer.file;
      if (!file || typeof file !== 'object' || !validFile(file.name)) fail(at + ' has no file in ' + FOLDER + '/');
      if (!Number.isInteger(file.size) || file.size < 0 || typeof file.sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(file.sha256)) {
        fail(at + ' has no fingerprint for ' + file.name);
      }
      const opacity = Number(layer.opacity);
      return {
        name: Layers.cleanName(layer.name, at),
        visible: layer.visible !== false,
        opacity: Number.isFinite(opacity) ? Math.min(1, Math.max(0, opacity)) : 1,
        blend: Layers.BLEND_MODES.includes(layer.blend) ? layer.blend : 'source-over',
        file: { name: file.name, size: file.size, sha256: file.sha256.toLowerCase() },
      };
    });
    const active = Number.isInteger(data.active) && data.active >= 0 && data.active < layers.length ? data.active : layers.length - 1;
    const source = typeof data.source === 'string' && data.source.length <= MAX_SOURCE ? data.source : null;
    return { name: Values.baseName(String(data.name === undefined || data.name === null ? '' : data.name) + '.x'), source, width: data.width, height: data.height, active, layers };
  }

  // Whether a file read back is the one the project saved: the same size and SHA-256.
  function same(print, got) {
    return !!print && !!got && got.size === print.size && String(got.sha256).toLowerCase() === String(print.sha256).toLowerCase();
  }

  // A digest (an ArrayBuffer or bytes) as lower-case hex.
  function hex(digest) {
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  }

  // What the status line says about one layer file that was not as saved.
  // `problem` is 'missing' (it could not be read), 'unreadable' (it is no
  // picture), 'changed' (another fingerprint) or 'size' (another size than the
  // document's; `width` and `height` are its own).
  function note(problem) {
    const { file, layer } = problem;
    if (problem.kind === 'missing') return file + ' is missing, so ' + layer + ' is empty';
    if (problem.kind === 'unreadable') return file + ' is not a picture Bloom can read, so ' + layer + ' is empty';
    if (problem.kind === 'changed') return file + ' has changed since the project was saved; ' + layer + ' shows it as it is now';
    if (problem.kind === 'size') return file + ' is ' + problem.width + ' × ' + problem.height + ', not the picture\'s size; ' + layer + ' has it from the top left corner';
    return file + ': ' + problem.kind;
  }

  const api = { KIND, VERSION, FOLDER, MAX_LAYERS, layerFiles, validFile, build, read, same, hex, note };
  root.BloomProject = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
