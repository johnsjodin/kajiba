# Video Editor

Johns lilla videoredigerare för korta klipp från bild-till-video-modeller (Wan): klipp ihop, trimma,
vänd baklänges, plocka ut enstaka rutor, exportera MP4 eller spritesheet. Syskon till
`apps/audio-editor` och byggd likadant: vanilla JS, ingen build, inga beroenden, bara Chromium.
Öppnas genom att dubbelklicka `index.html`, därför klassiska skript (inga ES-moduler, inget `fetch`
i appens egna flöden).

- `src/seq.js`: ren sekvenslogik (vilken källruta visas på en position, trimning, baklänges, ordning,
  rutnät för spritesheet). Inga webbläsar-API:er; körs i node-testerna. Ändrar aldrig sin indata.
- `src/history.js`: ångra och gör om som ren data (två staplar av steg). Samma fil som i Audio Editor.
- `src/settings.js`: läser Forges text om hur klippet gjordes (prompt, negativ prompt, raden med
  Steps, Seed, Refiner och resten) till nycklar och värden. Texten hämtas ur filen av `MP4.description`.
- `src/crop.js`: beskärning som geometri: vilken del av bilden som behålls och var en ruta ritas för
  att bara den delen ska synas. Beskärningen gäller hela sekvensen och anges i första klippets pixlar.
- `src/colour.js`: ett klipps färgkorrigering: per kanal `ut = in * gain + offset`, uträknad ur
  medelvärde och spridning i två rutor som ska se lika ut (slutet av klippet före, början av detta).
  Gain hålls inom 0,5 till 2 och offset inom ±128, så två olika bilder inte kan förstöra klippet.
- `src/project.js`: projektfilen (JSON): kliplistan med trim, fart, hold och färgkorrigering
  (`colour`, bara på klipp som har en), bildfrekvens och
  beskärning. Filmerna ligger inte i den; klippen matchas mot filer på filnamn och rutantal.
- `src/yuv.js`: RGBA till I420 i begränsat omfång (BT.601 eller BT.709), det MP4-kodaren matas med.
- `src/mp4.js`: läser rutantal, bildfrekvens och storlek ur en MP4, och skriver en MP4 med ett
  H.264-spår. Egen kod i stället för ett bibliotek; testad mot filer från FFmpeg.
- `src/webm.js`: skriver en WebM med ett VP9- eller VP8-spår (EBML, ett kluster per nyckelruta,
  cue-lista före klustren). Testerna läser tillbaka filen med en egen EBML-läsare.
- `src/gif.js`: animerad GIF: en gemensam palett på 256 färger (median cut över ett 15-bitars
  histogram), hela rutor, LZW. Testerna avkodar filen med en egen GIF-läsare.
- `src/webp.js`: animerad WebP. Webbläsaren kan bara koda stillbilder, så varje ruta kodas som en
  egen WebP och bilddatan läggs i en gemensam fil (VP8X, ANIM, en ANMF per ruta). Kontrollerat
  2026-11-17 med Chromes `ImageDecoder`: rätt antal rutor och tider, förlustfri variant pixelexakt.
- `src/app.js`: gränssnitt, inläsning, uppspelning, export. `window.VideoEditor` finns för prov från
  konsolen (`addUrl(url, name)` laddar ett klipp utan fildialog; `buildVideo('mp4' | 'webm')`,
  `buildGif()` och `buildSheet('png' | 'webp')` ger exporten utan spardialog).

## Hur det hänger ihop

- **Hur en fil läses avgör `Seq.readPlan`**: MP4-huvudets rutantal tros bara när dess bildfrekvens
  är 1 till 120 och rutantalet ryms i speltiden; annars räknas det ur speltiden och rutan för
  bildfrekvens. Högst 7200 rutor (`Seq.MAX_FRAMES`, en minut i 120 fps), och en video utan läsbar
  längd nekas med ett eget meddelande. Förut jämförde spärren huvudet med sig självt, så en
  förfalskad fil kunde begära hundratusentals rutor (granskningen 2026-11-22).
- **Ångra håller högst 512 MB rutor som bara ångra-steg använder** (`UNDO_BYTES`): `History.fit`
  med `Seq.sourceBytes` släpper de äldsta stegen. Det körs i `renderAll`, eftersom det först efter
  ändringen går att veta vad sekvensen själv använder. `history.js` är samma fil i Audio Editor
  (ett test där håller dem lika).
- **Gränser har ett hem i `seq.js`**: hålltiden (`MAX_HOLD`, `holdCount`), övertoningen
  (`MAX_FADE`). `project.js` har egna konstanter med samma värden, och testerna håller dem och
  `index.html` lika.
- **GIF högst 50 fps** (`Gif.MAX_FPS`, `Gif.rateProblem`): webbläsare visar en ruta på en
  hundradel som en tiondel.
- **Övertoning och färgmatchning följer klippet** när det flyttas eller dupliceras (John,
  2026-11-22). Bara det som skärs ur ett klipp (hold, vägen tillbaka i out and back) tappar sin
  övertoning.
- **Alla rutor läses in i minnet** (`ImageBitmap` per ruta) när ett klipp läggs till: ett
  `<video>`-element söks till mitten av varje ruta, `(n + 0,5) / fps`. Rutantal och bildfrekvens kommer
  ur MP4-huvudet, inte ur `duration`. Kontrollerat 2026-11-16 mot FFmpeg på två Wan-klipp med
  B-rutor: alla 81 rutor rätt, i rätt ordning.
- **Export till MP4 och WebM:** WebCodecs `VideoEncoder` (H.264 i `avc`-format, eller VP9) och
  `MP4.mux` / `WebM.mux`. Kontrollerat med ffprobe och ruta för ruta mot källan, också för ett
  baklängesvänt klipp. Mätverktyget (minsta avstånd mot 120 × 120 gråskala) ger två till tre
  nästan-oavgjorda för VP9 där grannrutorna i källan är så gott som lika; aldrig mer än en ruta fel.
- **Skalan gäller alla exporter** (`outSize()`), och måtten hålls jämna eftersom H.264 kräver det.
- **Spritesheet som WebP är förlustfri** (`quality: 1`), kontrollerad pixel för pixel mot PNG-arket;
  ungefär halva filstorleken. WebP tar högst 16383 pixlar per sida, därav gränsen.
- **Ångra** (`history` i `app.js`) sparar gamla kliplistor; listorna ändras aldrig på plats. En källas
  rutor ligger kvar i minnet så länge ett klipp eller ett ångra-steg använder den (`live`,
  `releaseUnused`), och historiken töms hellre än att ett nytt klipp nekas för minnets skull.
- **Spardialogen kommer före exporten** (`pickTarget`, sedan `writeTarget`): Chrome öppnar den bara
  inom några sekunder från klicket. Ett skrivfel visas som fel, det göms inte bakom en nedladdning.
- **Mellanslag är play/stop** överallt utom i en kryssruta eller rullista med tangentbordsfokus; en
  kryssruta som klickats med musen släpper fokus igen. Samma regel i Audio Editor.
- **Tre kolumner** (`main` är ett rutnät): klippen till vänster, bilden i mitten, verktygen för det
  valda klippet till höger. Kliplistan är det enda som växer och rullar i sin egen kolumn, så
  verktygskolumnen behöver aldrig rullas (John, 2026-11-17). Under 1100 px lägger sig klippen
  överst i högerkolumnen.
- **Verktygskolumnen får inte behöva rullas** på Johns skärm (fönster 1707 × 912). Den sprack tre
  gånger under utbyggnaden, varje gång av en ny grupp eller en lång rad. Efter varje ändring i
  `#tools`: mät `scrollHeight` mot `clientHeight` för varje öppen grupp gånger varje exportformat,
  också med ett filnamn på 80 tecken utan mellanslag. Nya verktyg per klipp läggs som en fällbar
  grupp i dragspelet (`<details class="group" name="clip-tools">`, en öppen åt gången), inte i en
  meny (John valde det framför ett menyfält, 2026-11-17).
- **Varje kontroll har en hovertext, och all text har pil som markör** (John, 2026-11-17, gäller
  hela sviten). `title` sitter på kontrollen eller på etiketten den står i. Grupperna Clips, Clip
  settings, Trim, Direction och Export har sin förklaring som hovertext på rubriken, eftersom
  verktygskolumnen inte har plats för en rad till; de fällbara har både rad och hovertext. En ny
  kontroll utan `title` är ett fel: mät med `~/.claude/skills/uicheck/editors-help-audit.js`.
- **`help.html` förklarar varje kontroll, med exempel och hela arbetsflöden** (John, 2026-11-17; planen
  i `C:\CKG\docs\editor-help-plan.md`, förlaga för de två andra apparna). Den öppnas med Help-länken
  i sidhuvudet och med F1, i ny flik, och får rulla. `tests/help.test.js` håller den i takt med appen:
  varje knapp, fält, rullista och kryssruta i `index.html` ska ha en post `<dt data-for="id id">Namn,
  Namn</dt>` med namnet som det står på sidan, och hjälpen får inte nämna ett id som inte finns. **En
  ny kontroll kräver alltså en post i hjälpen**, annars är `npm test` rött. Varje påstående i hjälpen
  ska läsas ur koden eller provas, inte antas. `help.css` måste ta tillbaka `main` från `styles.css`
  (annars läggs texten i appens tre kolumner).
- **All ritning går genom `paintAt`** (förhandsvisning, miniatyrer, exporter, Save frame), som tar
  beskärning och övertoning ur `crop.js` och `Seq.locate`. En ny väg som ritar en ruta själv tappar
  båda. Själva rutan hämtas med `frameImage(clip, frame)`, som lägger på klippets färgkorrigering
  på en delad reservcanvas: rita den innan nästa anrop.
- **Färgmatchningen är en kryssruta i gruppen "Fade and colour"**, inte en egen grupp: med Crop öppen
  och formatet PNG files har verktygskolumnen 0 px till godo på Johns skärm, så en rubrikrad till
  (39 px) fick den att rulla. Av samma skäl får raden under fade-fältet vara högst två rader lång.
  Matchningen mäts en gång, när rutan kryssas i (klippet före som det visas, mot det här klippets fil).
  Kontrollerat 2026-11-17 mot en färgförskjuten kopia: från 28 nivåers skillnad till under 0,6.
- **MP4-kodaren får begränsat omfång, inte canvasen** (`src/yuv.js`, `Yuv.fromRgba`). Får Chromes
  H.264-kodare RGB skriver den fullt omfång utan att märka filen (ingen VUI i SPS), och spelare läser
  den som begränsat: exporten blev cirka 6 nivåer för ljus (rättat 2026-11-17). Matrisen följer
  höjden som spelare gissar den (BT.601 under 720 rader, BT.709 från 720), och `MP4.mux` skriver en
  `colr`-ruta så att ingen behöver gissa. WebM går kvar på canvasen: VP9-kodaren räknar om och
  märker strömmen själv, mätt och rätt.
- **Mät en export mot källan i absoluta nivåer**, inte bara rutordning:
  `node tests/colour-diff.js <källa> <ruta> <export> <ruta>` läser en ruta ur vardera med FFmpeg och
  slutar med fel när en kanal ligger mer än 2 nivåer ifrån. Felet ovan syntes bara i Chrome, inte i
  den inbyggda webbläsaren, så mät i den webbläsare som ska användas. Opera är inte mätt.
- **Ogg Theora går inte i webbläsaren** (ingen kodare). Redot spelar bara `.ogv`, så för spelet
  gäller spritesheet härifrån, eller MP4 som konverteras med FFmpeg.

Tester: `npm test` (node:test, inga paket). UI och kod på engelska.

**Logik som går att testa bor inte i `app.js`.** `app.js` rör DOM:en när den laddas och går inte att
ladda i node, så en regel som ligger där är otestad. Regler (vad ett trimfält betyder, vilken
bildfrekvens som gäller, när rutor får frigöras, om historiken ska ge vika för ett nytt klipp) läggs
i `seq.js` eller `history.js` med test, och `app.js` anropar dem. `tests/dev-server.test.js` startar
provservern på port 18765 och provar dess spärrar.

Prov i webbläsaren kräver http: `node tests/dev-server.js` serverar mappen på 127.0.0.1:8765 och
tar emot `POST /tmp/<namn>`, så att en export kan sparas i `tmp/` (gitignorerad) och granskas med
ffprobe. Urklipp ("Copy frame") går inte att prova genom automation: sidan måste ha fokus.
