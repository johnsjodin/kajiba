# Audio Editor

A small browser tool for editing sound files for games. Vanilla JavaScript, no build step, Chromium only.

## Run

Open `index.html` in Chrome (double-click it). Drop an audio file on the page or click Open.

## Features

- Cut: delete the selection, or keep only the selection
- Length: make the sound longer or shorter, with pitch kept or following the speed
- Pitch: shift in semitones without changing length
- Reverse, fade in, fade out, gain, normalize
- Loop playback of the selection
- Undo and redo
- Export to WAV (16 bit) or MP3, whole file or selection only

Tools apply to the selection if there is one, otherwise to the whole file.

## Mouse and keyboard

- Drag: select. Drag a selection edge: adjust it
- Click: place the cursor. Double-click: select all
- Mouse wheel: zoom. Shift + wheel: scroll
- Shift + click: select from the cursor (or the selection's other end) to the click
- Left and Right arrow: move the cursor eight pixels of the view, with Ctrl one pixel. With Shift: select. Home and End: the start and the end
- Space: play or stop. A tick box or the bitrate list that you reached with Tab keeps Space for itself
- Delete: delete selection
- Ctrl+Z, Ctrl+Y: undo, redo. Ctrl+A: select all

Opening or dropping another file is an undo step too: Ctrl+Z brings the previous sound back, with its edits. An export asks where to save before it starts encoding.

## Tests

```bash
npm test
```

## Third-party code

`vendor/lame.min.js` is [lamejs](https://github.com/zhuker/lamejs) 1.2.1 (LGPL-3.0), used for MP3 export.
