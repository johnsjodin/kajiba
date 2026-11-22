// Which project an editor works in: the start page opens an editor with the
// project's name in the address (?project=Ada%20laughing), and the editor reads
// it from there. Pure, so it runs in node tests.
(function (root) {
  'use strict';

  const EDITORS = ['cut', 'bloom', 'wave'];
  const NAMES = { cut: 'Cut', bloom: 'Bloom', wave: 'Wave' };

  // The address of an editor's page from the start page, with the project when there is one.
  function editorUrl(editor, project) {
    if (!EDITORS.includes(editor)) throw new Error('No editor called ' + editor);
    const page = '../editors/' + editor + '/index.html';
    return project ? page + '?project=' + encodeURIComponent(project) : page;
  }

  // The project named in a page's address (location.search), or null.
  function projectFrom(search) {
    try {
      const name = new URLSearchParams(String(search || '')).get('project');
      return name && name.trim() ? name : null;
    } catch (err) {
      return null;
    }
  }

  const api = { EDITORS, NAMES, editorUrl, projectFrom };
  root.Session = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
