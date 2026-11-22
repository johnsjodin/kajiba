# Cut

The video editor of Kajiba: joins short video clips and picks out single frames, made for clips from image-to-video models. Vanilla JavaScript, no build step, no dependencies. It runs inside the Kajiba app (`npm start` in the root), not on its own.

## Help

`help.html` explains every control, with examples and worked jobs from start to finish. The Help button in the top bar and F1 open it in a window of its own.

## Files and projects

- **Open file** (Ctrl+O) adds video files to the sequence, through Kajiba's file dialog; dropping them on the page does the same. MP4 is read as it is. Any other kind of video (WebM, MOV, MKV, AVI, OGV) is first turned into an MP4 by FFmpeg, which also counts its frames exactly; without FFmpeg it is read as before, with the frame count worked out from the frame rate box.
- **Save project** (Ctrl+S) saves the sequence to the current project, `projects/<name>/video/project.json`, and copies every clip's video file into that folder (the same file once; two files of one name become `out.mp4` and `out-2.mp4`). Each clip names its file there with its size and SHA-256. With no project it asks for one, or makes a new one.
- **Save project as** (Ctrl+Shift+S) saves to another project, or a new one.
- **Open project** (Ctrl+Shift+O) opens a project's sequence from its folder. A file that is missing or has changed since the save is named in the status line, and its clips are left out; the rest opens. Opening Cut from the start page with a project opens it at once.
- A project file from the Video Editor (version 1) still opens with Open file, and asks for its videos by name.
- Leaving Cut with changes that were neither saved nor exported asks first.

## Features

- Several clips in a row, played as one sequence
- Trim each clip to a range of frames
- Play a clip backwards
- Duplicate, reorder and remove clips
- Out and back: one click adds a copy that plays the clip back to where it started, without repeating the turning frame or the first frame, so the pair loops cleanly
- Speed per clip: 25, 50, 200 or 400 percent. Slower shows every frame two or four times, faster skips frames
- Hold: stay on the frame shown for a number of frames, for example a smile at its peak for half a second. The clip is cut in three around that frame; hold it again with another number to change the length
- Fade: a clip can fade in over the end of the clip before it. The two share a number of frames, shown mixed, which hides a jump in colour or pose between two clips; the sequence gets that much shorter. A fade is at most half of each of the two clips
- Match colour: tick "Match colour to the clip before" under Fade and colour, and the clip's light and colour are moved onto the clip before it. The last frame of the clip before is compared with the first frame of this one, so it works best where the second clip starts on the picture the first ends on. It is measured once, when the box is ticked; untick and tick it to measure again after a trim. Every export uses the corrected picture
- Crop: open Crop and drag in the picture to mark the part to keep, for example only the face. It goes for the whole sequence and every export
- Small pictures of the frames along the strip under the picture
- The prompt and settings a generator stored in the clip's file (Forge writes them into every MP4) are shown beside the clip list
- Scanlines in the preview, to see the clip roughly as a game shows it; exports are not affected
- Step frame by frame, and loop the whole sequence
- Copy the frame shown to the clipboard

Every frame of a clip is read into memory when it is added, so stepping and playback are exact. That suits clips of a few seconds; long videos will not fit.

The picture size and the frame rate follow the first clip. A clip of another size is scaled to fit. The frame rate box changes the speed of playback and of every export.

## Export

Export (Ctrl+Shift+E) writes into the current project's `video` folder with no dialog, and never over a file: a taken name gets a number (`smile-edit-2.mp4`). With no project, a save dialog asks where. Scale sets the picture size of every export: 100, 75, 50 or 25 percent of the sequence's size.

- MP4 (H.264) and WebM (VP9) hold every frame at the frame rate in the box. WebM files are smaller
- Ogg Theora (`.ogv`), which Redot plays, is made by FFmpeg from the frames as Cut draws them; only there when FFmpeg is. A frame that repeats the one before is stored by Theora as an empty packet, which players show as the same picture
- GIF uses one palette of 256 colours for the whole animation, chosen from the frames. It loops forever. Flat, drawn pictures keep well; soft gradients show bands
- Animated WebP keeps full colour and loops forever. The lossy kind is smaller than a GIF of the same clip and looks better; the lossless kind keeps every pixel and is several times larger
- PNG files: one file per frame, named after the first clip, `smile-0001.png` and up, in a new folder of their own: `frames/smile_1` in the project (`smile_2` the next time), or `smile_1` in a folder you choose
- The WebP sprite sheet is lossless: the same pixels as the PNG, in about half the file size
- PNG frame: the frame shown, at full size. It always asks where, starting in the project's `image` folder, so that Bloom can open it

The sprite sheet's file name carries its layout, for example `smile-sheet-9x9-81f-16fps.png`: 9 columns, 9 rows, 81 frames, 16 frames per second. One side of the sheet can be at most 16383 pixels; pick a smaller scale if it does not fit.

## Mouse and keyboard

- Click or drag the strip under the picture: move through the sequence
- Left and Right arrow: one frame. With Shift: ten frames. Home and End: first and last frame
- Up and Down: the start or end of the clip, then of the clip before or after
- Space: play or stop. A tick box or a list that you reached with Tab keeps Space for itself
- I and O: the current clip starts or ends at the frame shown. Delete removes it
- Ctrl+Z, Ctrl+Y or Ctrl+Shift+Z: undo, redo
- Ctrl+O, Ctrl+Shift+O, Ctrl+S, Ctrl+Shift+S, Ctrl+Shift+E: open file, open project, save project, save project as, export
- Ctrl+C: copy the frame shown

The current clip is the one the playhead is in. Trim and direction apply to it.

## Tests

```bash
node --test
```

in this folder runs the unit tests and the e2e tests in the real app (`tests/cut.e2e.test.js`, `tests/projects.e2e.test.js`). `npm test` in the root runs everything.

`node tests/colour-diff.js <source> <frame> <export> <frame>` checks an exported video's colours against its source. It reads one frame of each with FFmpeg and fails when a colour channel's mean is more than 2 levels off.

## Limits

- No sound: clips are read as pictures only
- MP4 files get exact frame counts from the file, other kinds from FFmpeg. Without FFmpeg, other kinds are read by the frame rate in the box, so set it first; a video Chromium cannot play cannot be opened, and there is no Theora export
- One clip is at most 7200 frames (a minute at 120 fps). Clips that only undo steps still hold take at most 512 MB; past that the oldest steps are let go
- GIF export goes up to 50 fps: GIF frame times are hundredths of a second, and players slow down anything shorter than two
