# Audio Editor

Johns lilla ljudredigerare för spelljud. Vanilla JS, ingen build, bara Chromium. Öppnas genom att
dubbelklicka `index.html`, därför klassiska skript (inga ES-moduler, inget `fetch`).

- `src/dsp.js`: ren signalbehandling på `Float32Array`-kanaler (klipp, reverse, fade, gain,
  omsampling, WSOLA-tidssträckning, pitch). Inga webbläsar-API:er; körs också i node-testerna.
  Funktionerna ändrar aldrig sin indata, och ångra-historiken bygger på det.
- `src/fx.js`: effekter och generator som rena funktioner (tystnad: hitta, klipp, lägg in; mono, stereo,
  kanalbyte; sömlös loop; bas- och diskantskärning; bitkrossning; eko; rumsklang; blanda in ett annat
  ljud; ton, brus och svep). Kastar aldrig på dålig indata: tal kläms in i sina gränser, och ett sampel
  som inte är ett ändligt tal räknas som tystnad i allt som har minne (filter, eko, rumsklang).
- `src/wav.js`: WAV-kodning (16 bitar) och läsning av samplingsfrekvens ur huvudet.
- `src/sel.js`: markör och markering som ren data (ankare, rörlig ände, pilar, Shift+klick).
- `src/len.js`: Length-verktygets siffror (inskrivna sekunder gäller exakt, gränserna 10 till 1000 %).
- `src/history.js`: ångra och gör om som ren data. Samma fil som i Video Editor.
- `src/app.js`: gränssnitt, vågform på canvas, uppspelning, export. `window.AudioEditor` finns för prov
  från konsolen (`setDoc(chs, sr, name)` laddar en signal utan fil, `setMix` likaså för Mix in file,
  `select(s, e)` markerar, `build('wav')` och `buildPieces()` ger exporten utan spardialog).
- `vendor/lame.min.js`: lamejs 1.2.1 (LGPL-3.0) för MP3-export. Enda beroendet.

Regler som gäller framåt (granskningen 2026-11-16, detaljer i `docs/session-log/`):

- **Volume ligger i sidhuvudet med avsikt** (John). Det som gäller hela filen är menyer i sidhuvudet
  (`details.menu`, en öppen åt gången: Generate, Channels, Export med Split at silence), som i Image Editor.
- **Sidopanelen är ett dragspel** (`<details class="fold" name="tool">`, en grupp öppen åt gången) och
  **får inte behöva rullas** i Johns fönster (1707 × 912). Efter varje ändring i `#tools`: mät
  `scrollHeight` mot `clientHeight` med varje grupp öppen och ett filnamn på 80 tecken (`T.fit()` i
  provhjälparna, se sessionsloggen 2026-11-17). Ett nytt verktyg blir en ny grupp eller en rad i en befintlig.
- **En effekt med inställningar registreras med `effect(applyId, previewId, read)`** i `app.js`: `read`
  läser fälten med `field()` (säger vad som är fel och ger `null`) och ger `{ label, fn }`. Apply och
  Preview delar då samma läsning. Svansen från eko och rumsklang läggs ovanpå det som följer
  (`FX.spliceWithTail`), så en effekt på en markering flyttar aldrig resten av ljudet.
- **Ett avstängt läge sätts i `updateUi`**, aldrig i en klickhanterare: Mix in kräver en vald fil, Save
  pieces kräver bitar som hittats i det ljud som är öppet nu (`pieces()` jämför dokumentet), kanalknapparna
  följer antalet kanaler.
- **Ett filbyte är ett ångra-steg** (`setDoc` lägger det gamla dokumentet i historiken).
- **Spardialogen kommer före kodningen** (`pickTarget`, sedan `writeTarget`), som i Video Editor.
- **Mellanslag är play/stop** överallt utom i en kryssruta eller rullista med tangentbordsfokus; en
  kryssruta som klickats med musen släpper fokus igen. Pilarna flyttar markören, med Shift markerar de.
- **Seconds-fältet gäller exakt** (`lenSeconds`); Percent visar det bara avrundat.

Tester: `npm test` (node:test, inga paket). UI och kod på engelska.

**Logik som går att testa bor inte i `app.js`.** `app.js` rör DOM:en när den laddas och går inte att
ladda i node, så en regel som ligger där är otestad. Regler läggs i en ren fil (`dsp.js`, `sel.js`,
`len.js`, `history.js`) med test, och `app.js` anropar dem.

Prov i Chrome genom tillägget kräver http (tillägget öppnar inte `file://`):
`node tests/dev-server.js` serverar mappen på 127.0.0.1:8767 (finns i `C:\CKG\.claude\launch.json`)
och tar emot `POST /tmp/<namn>.wav` eller `.mp3`, så att en export kan sparas i `tmp/` (gitignorerad)
och granskas med ffprobe. Servern svarar bara sin egen värd och sitt eget ursprung;
`tests/dev-server.test.js` provar spärrarna på port 18767.
