# Cut

Videoeditorn i **Kajiba** (Johns editor-svit; läs rotens `CLAUDE.md` och `docs/design.md` först):
korta klipp från bild-till-video-modeller (Wan) ihop, trimma, vänd baklänges, plocka ut rutor,
exportera video, animerad bild eller spritesheet. Hette Video Editor (`apps/video-editor`) innan den
flyttade in 2026-11-22. Vanilla JS, ingen build, klassiska skript (inga ES-moduler) som hittar
varandra som globaler.

Den körs **inne i Kajiba**, serverad som `kajiba://app/editors/cut/index.html`: ingen dubbelklick på
`index.html`, ingen provserver (`tests/dev-server.js` finns inte längre). Sidan har ingen Node.

## Filerna

Allt utom `app.js` är rena filer utan webbläsar-API:er som körs i node-testerna och aldrig ändrar
sin indata.

- `src/seq.js`: sekvensen. Vilken källruta en position visar (`locate`, `starts`, övertoningar),
  trim, fart, hold, baklänges, ordning, rutnät för spritesheet, inläsningsplan (`readPlan`),
  minnesregler (`room`, `sourceBytes`, `heldBytes`), vad ett trim- eller fade-fält betyder
  (`trimTyped`, `fadeTyped`), texterna i kliplistan och under fade-fältet (`describe`, `fadeNote`),
  vilka rutor färgmatchningen jämför (`matchFrames`), och upp- och nedpil (`clipEdge`).
- `src/naming.js`: namnen på allt Cut skriver (export, PNG-filer, spritesheet med layout i namnet,
  sparad ruta, projekt) och hur ett långt namn kortas.
- `src/output.js`: exportens tal: storlek (skala, jämna sidor), bitrate, rutornas tider, GIF:ens
  urvalssteg, megabyte i statusraden.
- `src/playback.js`: var uppspelningen börjar, positionen medan den spelar (loop eller stopp),
  positionen under pekaren i remsan, och att en position hålls inom sekvensen.
- `src/keys.js`: Cuts kortkommandon som data (`CutKeys.TABLE` ovanpå `Keys.COMMON` i
  `shared/keys.js`), vilka knappar som gör samma sak (`BUTTONS`) och slutet på deras hovertext (`hint`).
- `src/crop.js`: beskärning som geometri, och vad de fyra fälten betyder (`typed`). Gäller hela
  sekvensen, i första klippets pixlar.
- `src/colour.js`: färgkorrigering per kanal, `ut = in * gain + offset`, ur medelvärde och spridning
  i två rutor; gain 0,5 till 2, offset ±128. `matchNote` är statusraden efter en matchning.
- `src/project.js`: projektfilen (JSON). Gränserna (fart, hold, fade, färg) läser den ur `Seq` och
  `Colour`, inga egna kopior. Filmerna ligger inte i den; klippen matchas på filnamn och rutantal.
- `src/settings.js`: Forges text om hur klippet gjordes, till nycklar och värden.
- `src/yuv.js`, `src/mp4.js`, `src/webm.js`, `src/gif.js`, `src/webp.js`: kodning och containrar,
  egen kod, provad mot FFmpeg och Chromes `ImageDecoder`.
- `../../shared/history.js`: ångra och gör om som ren data, delad i sviten.
- `src/app.js`: DOM, inläsning, uppspelning, export, tangentbord. Bara anrop till filerna ovan.
  `window.VideoEditor` finns för prov (`addUrl(url, name)` laddar ett klipp utan fildialog, också
  från en blob-URL; `buildVideo`, `buildGif`, `buildSheet`, `buildWebp` ger exporten utan spardialog).

## Regler

- **Logik bor inte i `app.js`** (John: "Clean code ska alltid gälla i alla projekt"). `app.js` rör
  DOM:en när den laddas och går inte att ladda i node, så en regel där är otestad. En regel eller
  uträkning läggs i en ren fil med test med exakta förväntade värden, och `app.js` anropar den.
- **Ett nytt skript läggs i `index.html` efter skripten det använder**, och `app.js` sist.
  `tests/page.test.js` håller det: varje fil i `src/` laddas en gång, en fil som gör
  `root.X || require(...)` laddas efter den, och varje global i `app.js`:s `/* global */` finns.
- **Kortkommandon finns bara i `src/keys.js`.** Handlaren i `app.js` frågar `Keys.action(CutKeys.TABLE, ev)`
  och avgör sedan om tangenten får tas här: ett sifferfält behåller pilar, Home, End, Delete,
  bokstäver och Ctrl+Z/Y; en rullista pilar och bokstäver; mellanslag går till play/stop utom i en
  kryssruta, rullista eller rubrik med tangentbordsfokus (egen lyssnare i capture-fasen); F1 och
  Ctrl+S fungerar överallt. Upp och ned hoppar mellan klipp (`Seq.clipEdge`: inne i en övertoning
  är klippet som tonar in det aktuella), Delete tar bort klippet, Ctrl+Y och Ctrl+Shift+Z gör om
  (design.md, "Kortkommandon").
- **Hjälpen och hovertexterna testas mot tabellen** (`tests/help.test.js`): varje tangent i
  tabellen står i hjälpens tangentbordsavsnitt som `<kbd>Ctrl</kbd>+<kbd>Z</kbd>`, avsnittet nämner
  ingen tangent utanför tabellen (utom Enter, som hör till sifferfälten), en knapp i `BUTTONS` slutar
  sin `title` med `CutKeys.hint`, ingen annan `title` nämner en tangent, och knappens post i hjälpen
  nämner tangenterna. **En ny genväg kräver alltså tabell, hjälp och hovertext**, annars rött.
- **`help.html` förklarar varje kontroll** (`<dt data-for="id id">Namn, Namn</dt>`), med exempel och
  arbetsflöden; en ny kontroll utan post är rött. Varje påstående ska läsas ur koden eller provas.
  Den öppnas med Help och F1 i ett eget fönster. `shared/help.css` lägger texten i en kolumn.
- **Enter i ett sifferfält tillämpar det** (Frame rate, trim, fade, beskärning, via `change`), utom
  Hold-fältet, som väntar på knappen.
- **Raden under bilden (`#help`) är en rad** i Johns fönster (1707 × 912); en andra rad tar 17 px
  från bilden. E2e-testet mäter det.
- **Verktygskolumnen får inte behöva rullas** på Johns skärm. Den sprack tre gånger under
  utbyggnaden. Efter en ändring i `#tools`: mät `scrollHeight` mot `clientHeight` för varje öppen
  grupp gånger varje exportformat, också med ett filnamn på 80 tecken. Nya verktyg per klipp läggs
  som en fällbar grupp (`<details class="group" name="clip-tools">`, en öppen åt gången), inte i en
  meny (John, 2026-11-17). Färgmatchningen är därför en kryssruta i "Fade and colour", och raden
  under fade-fältet högst två rader.
- **Tre kolumner:** klippen, bilden, verktygen för det valda klippet. Bara kliplistan rullar.
- **Varje kontroll har en hovertext, och all text har pil som markör** (John, gäller hela sviten).
- **All ritning går genom `paintAt`** (förhandsvisning, miniatyrer, exporter, Save frame), som tar
  beskärning och övertoning; rutan själv kommer ur `frameImage(clip, frame)` med klippets
  färgkorrigering på en delad reservcanvas: rita den innan nästa anrop.
- **Gränser har ett hem:** hold (`Seq.MIN_HOLD`, `MAX_HOLD`, `holdCount`), övertoning
  (`Seq.MAX_FADE`), fart (`Seq.SPEEDS`, `STEPS`), färg (`Colour.valid`), högst 7200 rutor per klipp
  (`Seq.MAX_FRAMES`), GIF högst 50 fps (`Gif.rateProblem`).
- **Övertoning och färgmatchning följer klippet** när det flyttas eller dupliceras (John,
  2026-11-22); det som skärs ur ett klipp (hold, vägen tillbaka i out and back) tappar sin övertoning.
- **Alla rutor läses in i minnet** (`ImageBitmap` per ruta, sökt till `(n + 0,5) / fps`), högst
  3 GB. Ångra håller högst 512 MB som bara ångra-steg använder (`History.fit` med `Seq.sourceBytes`,
  körs i `renderAll`), och historiken töms hellre än att ett nytt klipp nekas.
- **Spardialogen kommer före exporten** (`pickTarget`, sedan `writeTarget`); ett skrivfel visas.
- **MP4 matas med YUV i begränsat omfång** (`Yuv.fromRgba`), inte canvasen: Chromes H.264-kodare
  skriver annars fullt omfång utan att märka det (cirka 6 nivåer för ljust, 2026-11-17). `MP4.mux`
  skriver en `colr`-ruta. WebM går på canvasen. Mätt i Chrome; inte mätt om i Kajibas Electron än.
- **Mät en export mot källan i absoluta nivåer:** `node tests/colour-diff.js <källa> <ruta> <export> <ruta>`
  (FFmpeg; fel över 2 nivåer).
- **Ogg Theora går inte** (ingen kodare i Chromium); spritesheet eller MP4 plus FFmpeg. FFmpeg i
  appen är steg 5.

## Prova

- `node --test` i den här mappen: enhetstesterna och `tests/cut.e2e.test.js`. `npm test` i roten
  kör allt.
- **I den riktiga appen, med Playwright** (Claude in Chrome når inte Electron):
  `tests/cut.e2e.test.js` startar Kajiba med `require('../../../tests/helpers/app.js')`, klickar
  `#open-cut`, laddar fixturerna genom `page.evaluate` som byte-lista till en blob-URL och
  `VideoEditor.addUrl` (`tests/` serveras inte till appen), trycker tangenter med
  `page.keyboard.press` och läser `VideoEditor.state`. Skärmbilder: `node tools/shot.js <mapp>
  editors/cut/index.html` i roten (1707 × 912).
- **Mutationstest:** `~/.claude/skills/safetynet/mutate.js` kopierar bara mappen den får, och
  testerna här når `../../../shared/` och `../../../tests/helpers/`. Kör den därför på en
  provrot med `shared/` och `editors/cut/` (utan e2e-filen); för fel i `app.js` en provrot med
  `package.json`, `main/`, `launcher/`, `shared/`, `tests/helpers/` och `editors/cut/`, och
  `NODE_PATH` mot huvudutcheckningens `node_modules`.
- Urklipp ("Copy frame") är inte provat genom automation.

Detaljerna från steg 2 (vad som flyttades, mutationerna): `C:\CKG\apps\kajiba\docs\stage2-cut.md`.
