# Image Editor

A small browser tool for touching up pictures, made for images from image generators: layers, a brush, cropping, a larger canvas, and the picture in and out through the clipboard. Vanilla JavaScript, no build step, no dependencies, Chromium only.

## Run

Open `index.html` in Chrome (double-click it). Drop an image on the page, paste one with Ctrl+V, or click Open.

## Features

- Open, drop or paste an image. In an open image, a dropped or pasted picture becomes a new layer
- Layers: add, remove, duplicate, reorder, show and hide, rename, opacity, blend mode, merge down, flatten
- Brush and eraser with size, hardness and opacity. Pipette and colour picker
- Light and colour for a layer: brightness, contrast, saturation, hue, colour balance and curves, shown as you change them
- Select a part with a rectangle or a lasso, with a soft edge; clear it, copy it to a new layer, move, turn and scale it
- Move a layer by dragging it
- Crop, scale, rotate a quarter turn, flip
- Extend the canvas on any side, transparent or filled with a colour
- Undo and redo for all of it
- Zoom and pan, with a checkerboard behind what is transparent
- Save as PNG, JPEG or WebP, or copy the merged image to the clipboard

## Layers

Every layer is as large as the canvas. A pasted or dropped picture is placed in the middle of a new layer at its own size; what does not fit on the canvas is cut off, so extend the canvas first if you need the room.

The tools work on the active layer, the one marked in the list. Merge down paints the active layer into the one below it, with its opacity and blend mode; a hidden layer cannot be merged. Flatten makes one layer of everything that shows.

## Selection

Select (M) drags a rectangle, Lasso (L) draws round a part freehand. Ctrl+A selects the whole image; Ctrl+D or Escape deselects, and so does a click with either tool. Soft edge is how many pixels the edge of the selection fades over.

While something is selected, the brush, the eraser and Light and colour work only inside it. Clear (Delete) rubs out what is selected on the active layer; To new layer copies it to a layer of its own.

To move what is selected, drag it with the Move tool, or type in Right and Down. Turn and Scale turn and resize it around its middle. The change is shown at once; Enter or Apply makes it one undo step, Escape, Cancel or Ctrl+Z puts it back, and anything else you do to the image applies it first. The selection follows what was moved. What ends up outside the image is cut off.

With a soft edge, the soft part of what you move blends into the picture that was there, so a part that is turned a few degrees and put down almost where it was leaves no see-through seam.

## Light and colour

The sliders and the curve work on the active layer. The layer shows the change at once, but the change is not part of the layer until you apply it:

- Apply (or Enter) makes it one undo step and sets everything back to zero
- Reset all (or Escape, or Ctrl+Z) drops it. Redo brings it back, until you do something else
- Compare shows the layer as it was while the button is pressed in
- Doing anything else to the image (painting, cropping, picking another layer, saving, copying) applies the change first, as its own undo step

Brightness moves everything towards white or black. Contrast turns the tones around the middle grey. Colour balance lifts or lowers the middle tones of one colour and leaves black and white alone. Hue turns the colours round the colour wheel; greys stay grey.

The curve maps dark tones (left) to light tones (right): pull the middle up to lighten, down to darken. Click to add a point, drag to move it, double-click to remove it. Channel picks the curve for all colours or for red, green or blue alone. With the curve in focus: Page Up and Page Down pick a point, the arrows move it (with Shift ten steps), Insert adds one, Delete removes it.

## Canvas

Extend canvas adds pixels on the sides you choose. The new area is transparent on every layer. With the fill set to the colour, the bottom layer gets that colour in the new area.

## Save and copy

Save and Copy take the whole image with all visible layers merged.

- PNG keeps transparency and loses nothing
- JPEG has no transparency: transparent areas become white
- WebP keeps transparency. At quality 100 it is lossless

## Mouse and keyboard

- Wheel: zoom around the pointer. Ctrl+0: show the whole image. Ctrl+1: 100%. Plus and minus: zoom in and out
- Hold Space and drag, or drag with the middle button: move the view. With the pointer away from the image, Space presses the control that has the focus instead
- B brush, E eraser, I pipette, V move, M select, L lasso, C crop
- [ and ]: smaller and larger brush
- Alt+click with the brush or the eraser: pick a colour
- Crop tool: drag a rectangle, then Enter to crop or Escape to drop it
- Ctrl+A: select all. Ctrl+D: deselect. Delete: clear what is selected
- Ctrl+Z: undo. Ctrl+Y or Ctrl+Shift+Z: redo
- Ctrl+S: save. Ctrl+C: copy the image. Ctrl+V: paste an image

## Tests

```bash
npm test
```

`node tests/dev-server.js` serves the folder on http://127.0.0.1:8766 for trying the app from a test.

## Limits

- An image can be at most 8192 pixels a side
- Undo keeps up to 100 steps or 512 MB of pixels, whichever comes first; the oldest steps go first
- Opening a new image replaces the one that is open. Undo brings it back
- No project file: layers are not kept when you save. Save writes one merged image
- Closing or reloading the tab asks first when the image has changed since it was opened, saved or copied
