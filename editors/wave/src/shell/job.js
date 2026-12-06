// What renders, which takes a while: it says how far it has got, nothing else can be changed meanwhile, and it can be
// stopped. Render in Mix and Compose's Make sample and Merge are such jobs.
/* global WaveApp, EngineHost */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, state, setStatus } = App;

  let job = null; // the one that is going on: { stop (ends what it is at), stopped, renders (whether it is runJob's), shown }

  // A job is shown (the page dimmed, Cancel, how far it has got) only once it has gone on for a moment: a short one only
  // flashed them (UX review 2026-12-06-3, L3). Nothing can be changed from the start, and Escape stops it.
  const SHOWN_AFTER = 300; // ms
  function newJob(renders) {
    const mine = { stop: () => {}, stopped: false, renders, shown: false };
    setTimeout(() => {
      if (job !== mine) return;
      mine.shown = true;
      App.updateUi();
    }, SHOWN_AFTER);
    return mine;
  }
  function sayHowFar(mine, name, part) {
    if (job === mine && mine.shown) setStatus(name + ': ' + Math.round(part * 100) + ' %. Press Cancel or Escape to stop.');
  }

  // Runs `work(render)`, where render(song, options, name) renders as EngineHost.render does and says how it goes with
  // `name`. It gives a function that puts what was made in place, once things can be changed again, and gives what to say.
  // `names` are what is said first, and when it fails or is stopped: { begins, failed, stopped }. What had the keyboard gets it
  // back, or else what `then()` gives.
  async function runJob({ begins, failed, stopped, then = () => null }, work) {
    const mine = job = newJob(true), had = document.activeElement;
    state.busy = true;
    App.updateUi();
    setStatus(begins);
    const render = (song, options, name) => {
      const { done, stop } = EngineHost.render(song, options, (part) => sayHowFar(mine, name, part));
      mine.stop = stop;
      if (mine.stopped) stop();
      return done;
    };
    let text, isError = false;
    try {
      const place = await work(render);
      if (mine.stopped) throw new DOMException('It was stopped.', 'AbortError');
      state.busy = false;
      text = place();
    } catch (err) {
      isError = err.name !== 'AbortError';
      text = isError ? failed + ': ' + err.message : stopped;
    }
    job = null;
    state.busy = false;
    App.updateUi();
    setStatus(text, isError);
    App.showNow();
    App.giveFocus(had, then());
  }

  const isWorking = () => !!job;
  const isShown = () => !!job && job.shown;
  // Whether what is going on renders (Render, Make sample, Merge), which Mix's Render button stops; Edit's Length and Pitch do not.
  const isRendering = () => !!job && job.renders;

  // One of Edit's long changes on the Worker (EngineHost.change), as the job that is going on: Cancel and Escape stop it, and
  // the status line says how far it has got. Gives a promise of the channels, which fails with an AbortError when it was
  // stopped. What calls it keeps everything else as it is meanwhile (state.busy).
  // (It is the job only once the Worker has it: one that cannot be started is no job that goes on. Code review 2026-12-06-3.)
  function away(label, name, args) {
    const mine = newJob(false);
    const { done, stop } = EngineHost.change(name, args, (part) => sayHowFar(mine, label, part));
    mine.stop = stop;
    job = mine;
    App.updateUi();
    return done.finally(() => {
      if (job === mine) job = null;
      App.updateUi();
    });
  }

  // Something else that takes a while and can be stopped, but leaves everything else as it is. check() throws when it has
  // been, and end() is when it is done.
  let task = null;
  function beginTask() {
    const mine = task = { stopped: false };
    return {
      check() { if (mine.stopped) throw new DOMException('It was stopped.', 'AbortError'); },
      end() { if (task === mine) task = null; },
    };
  }
  const canStop = () => !!job || !!task;
  // Whether Cancel is shown: for a job once it is shown, for a task at once.
  const showsCancel = () => (job ? job.shown : !!task);

  // Stops what is going on. Gives whether there was something.
  function stopJob() {
    if (!job && task) {
      task.stopped = true;
      return true;
    }
    if (!job) return false;
    job.stopped = true;
    job.stop();
    return true;
  }

  $('btn-stop-job').addEventListener('click', stopJob);

  Object.assign(App, { runJob, away, beginTask, isWorking, isShown, isRendering, canStop, showsCancel, stopJob });
})();
