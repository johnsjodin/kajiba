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

Regler som gäller framåt (granskningen 2026-11-16, detaljer i `docs/session-log/`):

- **Volume och export ligger i sidhuvudet med avsikt** (John): de rymdes inte i verktygskolumnen utan
  att den måste rullas. Flytta dem inte dit.
- **Ett filbyte är ett ångra-steg** (`setDoc` lägger det gamla dokumentet i historiken).
- **Spardialogen kommer före kodningen** (`pickTarget`, sedan `writeTarget`), som i Video Editor.
- **Mellanslag är play/stop** överallt utom i en kryssruta eller rullista med tangentbordsfokus; en
  kryssruta som klickats med musen släpper fokus igen. Pilarna flyttar markören, med Shift markerar de.
- **Seconds-fältet gäller exakt** (`lenSeconds`); Percent visar det bara avrundat.

Tester: `npm test` (node:test, inga paket). UI och kod på engelska.

Prov i Chrome genom tillägget kräver http (tillägget öppnar inte `file://`): servera mappen på
localhost under provet.
