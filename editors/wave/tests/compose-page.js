'use strict';
// What the app's tests of Compose do to the page, with a real mouse: one place for it all.

module.exports = function composePage(page) {
  // The song and where one is in it, once everything has been shown.
  const now = () => page.evaluate(() => new Promise((resolve) => {
    const { WaveApp: App } = window;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const { state } = window.AudioEditor;
      resolve({
        mode: state.mode, notes: App.notes(), at: App.at(), tracks: App.song().tracks.map((one) => one.name), patterns: App.song().patterns.map((one) => one.name),
        order: App.song().order, tempo: App.song().tempo, undo: state.work.songHistory.undo.length, playing: App.isPlaying(), recording: App.isRecording(),
        status: document.getElementById('status').textContent, focus: document.activeElement.id || document.activeElement.tagName,
      });
    }));
  }));
  // now(), once what a click leaves for later has been done: the app lets go of the keyboard after a timeout (app.js), runs a
  // menu's command after one (compose/commands.js), and shows what changed with the next picture. Playwright's next look
  // came before that in 14 of 20 clicks on John's computer and was red on GitHub's runner (tools/ci-env.js, 2026-12-08).
  // A timeout set now comes after those already set.
  const settled = async () => {
    await page.evaluate(() => new Promise((done) => setTimeout(done)));
    return now();
  };
  const keysOf = ({ notes }) => notes.map((n) => [n.start, n.key, n.length]);
  // Where a key (or a pad) and a tick are on the page.
  const spot = (key, tick) => page.evaluate(([k, at]) => {
    const { WaveApp: App } = window, lane = App.wideLane(), one = lane.keys.find((x) => x.key === k), box = document.getElementById('grid').getBoundingClientRect();
    return { x: box.x + lane.x + one.x + one.width / 2, y: box.y + App.headY() + (at - App.at().tick) * App.perTickY() };
  }, [key, tick]);
  const click = async (key, tick, options = {}) => { const { x, y } = await spot(key, tick); await page.mouse.click(x, y, options); };
  // Drags from one key and tick to another, in two steps, as a hand does.
  async function drag(from, to, { drop = true } = {}) {
    const a = await spot(...from), b = await spot(...to);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2);
    await page.mouse.move(b.x, b.y);
    if (drop) await page.mouse.up();
  }
  // Starts over with an empty song, on its first track and pattern.
  const fresh = async () => {
    await page.evaluate(() => {
      const { WaveApp: App } = window;
      App.stopSong();
      // Loop pattern on, as when Wave starts: a test that turned it off and then failed left the next ones playing the whole
      // song (compose.e2e on GitHub, 2026-12-08: one red test made two more red).
      App.setLoop(true);
      App.showWork(App.newWork());
      App.setRows(4);
      Object.assign(App.state.newNote, { notes: 1, hits: 0 }); // the box in the bar, which a new song keeps
    });
    await now();
  };
  // Opens the list of a button (a selector, or what Playwright found) and chooses by value, or by { label }.
  const pick = async (button, what) => {
    await (typeof button === 'string' ? page.locator(button) : button).click();
    await (typeof what === 'string' ? page.locator(`#pick-menu [data-value="${what}"]`) : page.getByRole('menuitem', { name: what.label, exact: true })).click();
  };
  // Count-in or Quantize, ticked or not, for a test of what is recorded. They are in the Recording menu, which a test of its
  // own opens (compose.e2e.test.js); here the menu stays shut, so that the keyboard is where the test left it.
  const tick = (id, on) => page.evaluate(([one, value]) => { document.getElementById(one).checked = value; }, [id, on]);
  return { now, settled, keysOf, spot, click, drag, fresh, pick, tick };
};
