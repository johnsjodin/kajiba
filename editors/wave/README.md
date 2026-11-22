# Wave

The sound editor in Kajiba: a small tool for editing sound files for games. Vanilla JavaScript, no build step.

## Run

Start Kajiba (`npm start` at its root) and choose Wave on the start page. Drop an audio file on the page or click Open.

## Help

`help.html` explains every control in plain words, with an example for each and worked jobs from start to finish. The Help button in the top bar and F1 open it in a new tab.

## Features

- Cut: delete the selection, or keep only the selection
- Silence: trim it away at both ends, insert it at the cursor, or mute the selection
- Length: make the sound longer or shorter, with pitch kept or following the speed
- Pitch: shift in semitones without changing length
- Reverse, fade in, fade out, gain, normalize
- Seamless loop: the end is faded into the start, so a background sound can go round without a click
- Filter: cut the bass below a frequency, the treble above one, or both
- Bit crush: fewer bits and a lower sample rate, for retro and computer sounds
- Echo and Reverb (room sound), with or without a tail that rings out past the end
- Mix in file: lay another sound on top of this one, from the cursor
- Generate: sine, square, saw and triangle tones, sweeps and noise
- Channels: make mono, make stereo, swap left and right
- Loop playback of the selection
- Undo and redo (the last 50 steps, as long as the sound they hold stays within 512 MB)
- Export to WAV (16 bit) or MP3, whole file or selection only
- Split at silence: every piece of sound between the pauses is saved as a WAV file of its own, in a folder you choose

Tools apply to the selection if there is one, otherwise to the whole file. Channels always apply to the whole file. Hold the pointer over a tool's name, a button or a box to read what it does. Filter, Bit crush, Echo, Reverb and Generate have a Preview button that plays the result without changing the sound.

Every tool is in view: editing in the panel to the left of the sound, export and effects in the panel to the right. Generate, Channels and Split are menus in the header; Escape or a click outside closes a menu.

Split never replaces a file: if the folder already has a file with one of the names, nothing is saved.

## Mouse and keyboard

- Drag: select. Drag a selection edge: adjust it
- Click: place the cursor. Double-click: select all
- Mouse wheel, or + and -: zoom. Ctrl+0: show the whole sound. Shift + wheel: scroll
- Shift + click: select from the cursor (or the selection's other end) to the click
- Left and Right arrow: move the cursor eight pixels of the view, with Ctrl one pixel. With Shift: select
- Home or Up, End or Down: the start and the end. With Shift: select up to there
- Space: play or stop. A tick box, a list or a menu button that you reached with Tab keeps Space for itself
- Enter in a number box: apply the tool the box belongs to
- Delete: delete selection
- Ctrl+Z: undo. Ctrl+Y or Ctrl+Shift+Z: redo. Ctrl+A: select all
- F1: open the help page

The shortcuts are a table in `src/keys.js`; the tests check the help page against it.

Opening or dropping another file is an undo step too: Ctrl+Z brings the previous sound back, with its edits. An export asks where to save before it starts encoding.

## Tests

```bash
node --test
```

This runs the unit tests and `tests/wave.e2e.test.js`, which starts the real app under Playwright.

`node tests/measure-fx.js` measures the effects with FFmpeg (needs `ffmpeg` and `ffprobe` on the path).

## Third-party code

`vendor/lame.min.js` is [lamejs](https://github.com/zhuker/lamejs) 1.2.1 (LGPL-3.0), used for MP3 export.
