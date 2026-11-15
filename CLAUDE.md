# Audio Editor

Johns lilla ljudredigerare för spelljud. Vanilla JS, ingen build, bara Chromium. Öppnas genom att
dubbelklicka `index.html`, därför klassiska skript (inga ES-moduler, inget `fetch`).

- `src/dsp.js`: ren signalbehandling på `Float32Array`-kanaler (klipp, reverse, fade, gain,
  omsampling, WSOLA-tidssträckning, pitch). Inga webbläsar-API:er; körs också i node-testerna.
  Funktionerna ändrar aldrig sin indata, och ångra-historiken bygger på det.
- `src/wav.js`: WAV-kodning (16 bitar) och läsning av samplingsfrekvens ur huvudet.
- `src/app.js`: gränssnitt, vågform på canvas, uppspelning, export. `window.AudioEditor` finns för prov
  från konsolen (`setDoc(chs, sr, name)` laddar en signal utan fil).
- `vendor/lame.min.js`: lamejs 1.2.1 (LGPL-3.0) för MP3-export. Enda beroendet.

Tester: `npm test` (node:test, inga paket). UI och kod på engelska.

Prov i Chrome genom tillägget kräver http (tillägget öppnar inte `file://`): servera mappen på
localhost under provet.
