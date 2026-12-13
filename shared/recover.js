// A copy of work that is not saved, kept while one works, so that a crash does not take it (docs/recovery.md; main/recovery.js has
// the folder). The same for all three editors: when a copy is due is decided here, what is in it by the editor.
//
//   const copies = KajibaRecover.attach({ unsaved, busy, now, write, say })
//     unsaved()  true while there is work that a crash would take: as for shared/leave.js, and also what has only been exported,
//                whose layers, clips or sounds are in no project (UX review 2026-12-13-6, M2)
//     busy()     true while the work is half way through something: the copy waits
//     now()      what the work is, as a list of values never changed in place: the same values are the same work
//     write(fresh)  writes the copy (kajiba.recovery); awaited. fresh: there is none, so none of its files either. False when it
//                could not be done just now (the work went on under it): tried again at the next look
//     say(text, error)  the status line: that a copy could not be kept is said, once
//   copies.end()      the page is being left and nothing is to be kept: the copy goes; awaited (shared/leave.js)
//   copies.gone()     the page goes away now, with nothing unsaved: the same, with no time to wait
//   copies.adopted()  a copy has been opened (kajiba.recovery.take): it is this page's, and it is the work as it is now
//   KajibaRecover.opening(id, work)  takes a copy and opens it with work(what it says); when that fails the copy is given back
//   KajibaRecover.asked()  the copy the start page opened the editor with (?recover=), once
(function (root) {
  'use strict';

  const TICK = 5000;  // how often it looks
  const MOST = 30000; // the longest that steady work goes without a copy

  const same = (a, b) => !!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]);

  // Whether a copy is due: the work is not what the copy has, and has been left alone since the last look (so that a copy never comes
  // in the middle of a run of strokes) or has changed for MOST. `since` is when it first differed.
  const due = ({ values, kept, seen, since, at }) => !same(values, kept) && (same(values, seen) || at - since >= MOST);

  function attach({ unsaved, busy, now, write, say }) {
    const api = root.kajiba && root.kajiba.recovery;
    let kept = null, seen = null, since = null, told = false, ended = false;
    let failed = null;  // { values, at }: the work a copy could not be made of; the same work waits for MOST before the next try
    let working = null; // the copy being written
    let going = false;  // gone() was called: the main process takes no more from this page

    async function copy(values) {
      let done = false;
      try {
        if (going) { // and yet the page is here: what it went to opened somewhere else
          await api.back();
          going = false;
        }
        done = (await write(!kept)) !== false;
        if (going) return;
        if (done) {
          kept = values;
          since = null;
          told = false;
        }
      } catch (err) {
        if (going) return;
        failed = { values, at: Date.now() };
        if (!told) say('No copy of the unsaved work could be kept, in case of a crash: ' + err.message, true);
        told = true;
      }
      if (!done && !kept) await api.drop().catch(() => {}); // the files of a first one that did not come about
    }
    // One that could not be removed is tried again at the next look.
    async function drop() {
      try {
        await api.drop();
        kept = null;
      } catch { /* it is still there, and still this page's */ }
    }
    // The page goes away. A copy on its way is not waited for: what it still has to write is refused (main/recovery.js, drop).
    async function letGo() {
      if (!kept && !working) return;
      going = true;
      kept = null;
      await api.drop(true, unsaved()).catch(() => {});
    }
    const run = (job) => (working = job.finally(() => { working = null; }));

    function look(soon) {
      if (working || ended) return working;
      if (!unsaved()) {
        seen = since = null;
        return kept ? run(drop()) : null;
      }
      if (busy()) return null;
      const values = now(), at = Date.now();
      if (failed && same(values, failed.values) && at - failed.at < MOST) return null;
      if (since === null) since = at;
      const yes = soon ? !same(values, kept) : due({ values, kept, seen, since, at });
      seen = values;
      if (same(values, kept)) since = null;
      return yes ? run(copy(values)) : null;
    }
    root.setInterval(() => look(false), TICK);

    return {
      // A copy now, without waiting for the work to be left alone: for the tests.
      soon: async () => { await working; await look(true); },
      adopted() { kept = now(); },
      async end() {
        ended = true;
        await letGo();
      },
      gone() { letGo(); },
    };
  }

  async function opening(id, work) {
    const api = root.kajiba.recovery, got = await api.take(id);
    try {
      return await work(got);
    } catch (err) {
      await api.back();
      throw new Error(err.message.replace(/\.$/, '') + '. The copy is still on the start page');
    }
  }

  function asked() {
    const url = new URL(root.location.href), id = url.searchParams.get('recover');
    if (!id) return null;
    url.searchParams.delete('recover');
    root.history.replaceState(null, '', url.pathname + url.search + url.hash);
    return id;
  }

  // "14:32", or "13 Dec 2026, 14:32" when it was not today.
  function when(ms, today = new Date()) {
    const at = new Date(ms), time = String(at.getHours()).padStart(2, '0') + ':' + String(at.getMinutes()).padStart(2, '0');
    return at.toDateString() === today.toDateString() ? time : at.getDate() + ' ' + at.toLocaleString('en', { month: 'short' }) + ' ' + at.getFullYear() + ', ' + time;
  }
  // What the status line says when a copy has been opened. `was`: the project it was open in, when it does not go back there.
  const openedText = ({ saved, project, was }) => 'Opened the copy from ' + when(saved) + '. It is not saved: Save project '
    + (project ? 'puts it in ' + project : 'asks where' + (was ? ', because ' + was + ' has been saved later or is gone' : ''));

  const api = { TICK, MOST, same, due, attach, opening, asked, when, openedText };
  root.KajibaRecover = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
