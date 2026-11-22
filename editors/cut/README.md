# Video Editor

A small browser tool for joining short video clips and picking out single frames, made for clips from image-to-video models. Vanilla JavaScript, no build step, no dependencies, Chromium only.

## Run

Open `index.html` in Chrome (double-click it). Drop video clips on the page or click Add clips.

## Help

`help.html` explains every control, with examples and worked jobs from start to finish. The Help button in the top bar and F1 open it in a new tab.

## Features

- Several clips in a row, played as one sequence
- Trim each clip to a range of frames
- Play a clip backwards
- Duplicate, reorder and remove clips
- Out and back: one click adds a copy that plays the clip back to where it started, without repeating the turning frame or the first frame, so the pair loops cleanly
- Speed per clip: 25, 50, 200 or 400 percent. Slower shows every frame two or four times, faster skips frames
- Hold: stay on the frame shown for a number of frames, for example a smile at its peak for half a second. The clip is cut in three around that frame; hold it again with another number to change the length
- Fade: a clip can fade in over the end of the clip before it. The two share a number of frames, shown mixed, which hides a jump in colour or pose between two clips; the sequence gets that much shorter. A fade is at most half of each of the two clips
- Match colour: tick "Match colour to the clip before" under Fade and colour, and the clip's light and colour are moved onto the clip before it. The last frame of the clip before is compared with the first frame of this one, so it works best where the second clip starts on the picture the first ends on. It is measured once, when the box is ticked; untick and tick it to measure again after a trim. Every export and Save frame use the corrected picture
- Crop: open Crop and drag in the picture to mark the part to keep, for example only the face. It goes for the whole sequence and every export
- Projects: Save project writes the clip list with its trims, speeds, holds, crop and frame rate to a small file. Open project reads it and asks for the video files it names; drop the project and its videos on the page together to open it in one go. The videos are not in the project file, so keep them, under the same names
- Small pictures of the frames along the strip under the picture
- The prompt and settings a generator stored in the clip's file (Forge writes them into every MP4) are shown beside the clip list
- Scanlines in the preview, to see the clip roughly as a game shows it; exports are not affected
- Step frame by frame, and loop the whole sequence
- Save the frame shown as a PNG, or copy it to the clipboard
- Export the sequence as a video: MP4 (H.264) or WebM (VP9)
- Export the sequence as an animated image: WebP (lossy or lossless) or GIF
- Export every frame: as PNG files in a folder, or as a sprite sheet with every frame in one image, row by row, as PNG or WebP

Every frame of a clip is read into memory when it is added, so stepping and playback are exact. That suits clips of a few seconds; long videos will not fit.

The picture size and the frame rate follow the first clip. A clip of another size is scaled to fit. The frame rate box changes the speed of playback and of every export.

## Export

Scale sets the picture size of every export: 100, 75, 50 or 25 percent of the sequence's size.

- MP4 and WebM hold every frame at the frame rate in the box. WebM files are smaller
- GIF uses one palette of 256 colours for the whole animation, chosen from the frames. It loops forever. Flat, drawn pictures keep well; soft gradients show bands
- Animated WebP keeps full colour and loops forever. The lossy kind is smaller than a GIF of the same clip and looks better; the lossless kind keeps every pixel and is several times larger
- PNG files in a folder: one file per frame, named after the first clip, `smile-0001.png` and up. Files with those names in the folder are replaced
- The WebP sprite sheet is lossless: the same pixels as the PNG, in about half the file size

The sprite sheet's file name carries its layout, for example `smile-sheet-9x9-81f-16fps.png`: 9 columns, 9 rows, 81 frames, 16 frames per second. One side of the sheet can be at most 16383 pixels; pick a smaller scale if it does not fit.

## Mouse and keyboard

- Click or drag the strip under the picture: move through the sequence
- Left and Right arrow: one frame. With Shift: ten frames. Home and End: first and last frame
- Space: play or stop. A tick box or the scale list that you reached with Tab keeps Space for itself
- I and O: the current clip starts or ends at the frame shown
- Ctrl+Z, Ctrl+Y: undo, redo. Adding, removing, moving, trimming and turning a clip can all be undone
- Ctrl+S: save the frame shown. Ctrl+C: copy it

An export asks where to save before it starts working.

The current clip is the one the playhead is in. Trim and direction apply to it.

## Tips

- Out and back: trim a clip where the motion peaks, duplicate it, and play the copy backwards. Set the copy's last frame one lower, so the turning frame is not shown twice.
- A clip made from the last frame of another starts on that same frame. Set its first frame to 2 to skip the repeat.

## Tests

```bash
npm test
```

`node tests/dev-server.js` serves the folder on http://127.0.0.1:8765 for trying the app from a test.

`node tests/colour-diff.js <source> <frame> <export> <frame>` checks an exported video's colours against its source. It reads one frame of each with FFmpeg and fails when a colour channel's mean is more than 2 levels off.

## Limits

- No sound: clips are read as pictures only
- MP4 files get exact frame counts from the file. Other formats are read by the frame rate in the box, so set it first
- One clip is at most 7200 frames (a minute at 120 fps). Clips that only undo steps still hold take at most 512 MB; past that the oldest steps are let go
- GIF export goes up to 50 fps: GIF frame times are hundredths of a second, and browsers slow down anything shorter than two
- No Ogg Theora export: browsers cannot encode it. Convert the MP4 with FFmpeg: `ffmpeg -i in.mp4 -c:v libtheora -q:v 8 out.ogv`
