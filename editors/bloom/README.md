# Bloom

The image editor of Kajiba, for touching up pictures from image generators: layers, a brush, cropping, a larger canvas, and the picture in and out through the clipboard. Vanilla JavaScript, no build step, no dependencies.

## Run

Start Kajiba (`npm start` in the root of the repository) and pick Bloom, on its own or beside a project. Drop an image on the page, paste one with Ctrl+V, or use Open file in the File menu (Ctrl+O).

## Projects

Save project (Ctrl+S) keeps the work in a project folder, `projects/<name>/image/`: each layer as a PNG in `layers/`, named after the layer, and `project.json` with the picture's size, the layers in order (name, whether it shows, opacity, blend mode), which one is active, and for each layer file its size and SHA-256. Open project (Ctrl+Shift+O) builds the picture again from them, as one undo step, and says plainly when a layer file is missing or has changed. The picture a layer was opened from is not copied in: its path is noted in `project.json`. Export (Ctrl+Shift+E) writes the finished picture into `image/`, never over a file; with no project it asks where.

## Help

`help.html` explains every control, with examples and worked jobs from start to finish. The Help button in the top bar and F1 open it in a window of its own.

## Features

- Open, drop or paste an image. In an open image, a dropped or pasted picture becomes a new layer
- Save the layers in a project and open them again later
- Layers: add, remove, duplicate, reorder, show and hide, rename, opacity, blend mode, merge down, flatten
- Brush and eraser with size, hardness and opacity. Pipette and colour picker
- Light and colour for a layer: brightness, contrast, saturation, hue, colour balance and curves, shown as you change them
- Select a part with a rectangle or a lasso, with a soft edge; clear it, copy it to a new layer, move, turn and scale it
- Remove a flat background, and give every layer the same outline
- Simple filters: pixel size, blur, sharpen, noise, scanlines
- A mask for an inpainting tool, painted on a layer of its own
- A look at the image without the active layer, to compare two pictures
- The same crop and scale for many files at once
- Move a layer by dragging it
- Crop, scale, rotate a quarter turn, flip
- Extend the canvas on any side, transparent or filled with a colour
- Undo and redo for all of it
- Zoom and pan, with a checkerboard behind what is transparent
- Export as PNG, JPEG or WebP, or copy the merged image to the clipboard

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

## Background

Background makes one flat colour of the active layer transparent. From the border takes the colour the border of the layer mostly has; Brush colour takes the brush colour instead (pick it from the image with the pipette first). The colour is kept until you pick another or open another image. A layer whose border is already see-through has no colour to give: use the pipette and Brush colour there.

- From the border inwards removes the colour only where it is connected to the border, so the same colour inside the figure (a white apron on a white background) stays. Everywhere removes it wherever it is
- Tolerance is how near the colour a pixel must be to go. Raise it a little at a time: too high, and light parts of the figure go too
- Soft outline lets the two pixels nearest to what was removed fade out, by how near the colour they are. It does not thin out the rest of the figure
- Take the colour out of the outline removes the background colour from those half see-through pixels, so no pale rim is left

The removal is shown at once and works like Light and colour: Apply or Enter keeps it, Reset, Escape or Ctrl+Z puts the background back, Compare shows the layer as it was. With a selection, only what is selected is changed.

For several pictures of one figure (one on each layer): remove the background on one of them, make that layer the active one, then Same outline cuts every other layer to its shape. Save each layer writes every layer as a PNG file of its own, under the layer's own name, into the project's `image/` folder, or with no project into a folder you pick (a layer the app named itself, such as Layer 2 or Mask, gets the image's name in front). A file that is already in the folder is never overwritten: the new one gets a number.

## Filters

Pixel size turns the layer into blocks, Blur softens it, Sharpen makes edges crisper, Noise adds grain, Scanlines darkens every n-th row (Scanline every sets n). They are done in that order, shown at once, and applied like Light and colour. Blur and Sharpen take about half a second to show on a 1024 by 1024 layer.

## Mask

For an inpainting tool that wants a black and white mask. New mask layer adds a see-through layer called Mask on top of all the others and picks the brush: paint over what should be redone, in a colour that shows against the picture. The group says which layer it takes the mask from. Save mask and Copy mask give a picture of the image's size that is white where the active layer is painted and black where it is not; tick Black where it is painted for the other way round. A soft brush gives a soft-edged mask. A layer with nothing painted on it, or painted all over, is refused: the wrong layer is probably active. Hide or remove the Mask layer before you export the image itself.

Cut out makes the layer below the active one see-through where the active layer is painted; Keep only makes it see-through everywhere else.

## Compare

To compare two pictures, put them on two layers (open one, drop or paste the other) and press H, or Compare in the Active layer group: the image is shown without the active layer until you press again. It is only a look: the layer is not hidden, nothing is recorded, the layer list says "left out while comparing", and anything you do to the image ends the look first. For a see-through overlay, lower the top layer's opacity instead; the blend mode Difference shows where two pictures differ.

## Many files

Does the same thing to many image files without opening them: Pick files, choose how to scale them (to a percent, a width, a height, or by the longest side), and tick Crop to the crop rectangle first to cut each one to the rectangle of the Crop menu (open one of the files to draw it). A line in the menu says what will be done. Save the files writes them in the format beside Export into a folder you pick, under their own names; a file that is already in the folder is never overwritten, the new one gets a number.

## Canvas

Extend canvas adds pixels on the sides you choose. The new area is transparent on every layer. With the fill set to the colour, the bottom layer gets that colour in the new area.

## Export and copy

Export and Copy take the whole image with all visible layers merged.

- PNG keeps transparency and loses nothing
- JPEG has no transparency: transparent areas become white
- WebP keeps transparency. At quality 100 it is lossless

## Mouse and keyboard

- Wheel (or Ctrl+wheel, a pinch on a touchpad): zoom around the pointer. Ctrl+0: show the whole image. Ctrl+1: 100%. Plus and minus: zoom in and out
- Hold Space and drag, or drag with the middle button: move the view. With the pointer away from the image, Space presses the control that has the focus instead
- B brush, E eraser, I pipette, V move, M select, L lasso, C crop, H compare
- [ and ], or Alt and the wheel: smaller and larger brush
- Alt+click with the brush or the eraser: pick a colour
- Crop tool: drag a rectangle, then Enter to crop or Escape to drop it
- Ctrl+A: select all. Ctrl+D: deselect. Delete: clear what is selected
- Ctrl+Z: undo. Ctrl+Y or Ctrl+Shift+Z: redo
- Ctrl+O: open a picture. Ctrl+Shift+O: open a project. Ctrl+S: save the project. Ctrl+Shift+S: save as another project. Ctrl+Shift+E: export
- Ctrl+C: copy the image. Ctrl+V: paste an image
- F1: open the help page

## Tests

```bash
npm test
```

`tests/bloom.e2e.test.js` tries Bloom in the real app under Playwright (`KAJIBA_SKIP_E2E=1` leaves it out).

## Limits

- An image can be at most 8192 pixels a side
- Filters and Background may use at most 2 GB of memory: Blur and Sharpen work up to about 5800 × 5800, Pixel size up to about 6700 × 6700
- Undo keeps up to 100 steps or 512 MB of pixels, whichever comes first; the oldest steps go first
- Opening a new image or a project replaces the one that is open. Undo brings it back
- A project keeps the layers, not the undo history, the selection or a crop rectangle; one picture to a project
- Leaving Bloom or closing Kajiba asks first when the image has changed since it was opened, saved in the project, exported or copied
