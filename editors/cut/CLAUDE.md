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
  sparad ruta) och hur ett långt namn kortas.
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
- `src/project.js`: projektfilen. Version 2 (`app: 'cut'`) är `projects/<namn>/video/project.json`,
  och varje klipp har sin fil i `video/` med fingeravtryck (`file: { name, size, sha256 }`, som
  `copyIn` ger). Version 1 (Video Editors `app: 'video-editor'`) läses fortfarande och matchas på
  filnamn och rutantal (`build`, allt eller inget); version 2 öppnar det som går (`sortFiles` ur
  `projects.check` och mappens lista, `buildSome`, `leftOut` säger vilka som saknas eller ändrats).
  `changed` avgör om sekvensen är osparad. `asksBeforeReplace`: att spara i ett annat projekt som
  redan har en Cut-sekvens frågar först (`Session.asksBeforeReplace` och en ruta i sidan,
  `KajibaProject.askReplace`, aldrig en systemruta). Ångra över Open project är svitens regel
  (`Session.wayBack`/`projectAfter` i `shared/session.js`): stegets `crosses` bär projektet som
  gällde före, så ångra och gör om över en öppning tar med projektet. Gränserna (fart, hold, fade, färg) läser den ur `Seq` och
  `Colour`, inga egna kopior.
- `src/opening.js`: hur en fil öppnas: när en video går genom FFmpeg (`plan`: allt som inte är MP4,
  när FFmpeg finns och filen har en sökväg; `retry`: en MP4 som Chromium inte spelar), rutantalet ur
  `kajiba.media.probe` (`header`), texterna om det, dialogens filter, och vilket projekt en
  project.json i projektmappen hör till (`projectOf`).
- `src/settings.js`: Forges text om hur klippet gjordes, till nycklar och värden.
- `src/yuv.js`, `src/mp4.js`, `src/webm.js`, `src/gif.js`, `src/webp.js`: kodning och containrar,
  egen kod, provad mot FFmpeg och Chromes `ImageDecoder`.
- `../../shared/history.js`: ångra och gör om som ren data, delad i sviten. `../../shared/prints.js`
  (`KajibaPrints`): SHA-256 som hex och en sökväg i en mapp. `../../shared/session.js`: svitens
  regler om projektet, och `Session.elsewhere` (ett ljud eller en bild nämner editorn för det).
- **Ett projekt som öppnats med klipp utelämnade** (`Project.leftOutOf`) räknas som osparat, och
  Save project in i det frågar först (`Project.dropsClips`, svitens ruta): annars skrevs
  `project.json` om utan de klippen (kodgranskningen 2026-11-22).
- `src/app.js`: DOM, inläsning, uppspelning, export, tangentbord, projekt. Bara anrop till filerna
  ovan, `window.kajiba` (filer, projekt, FFmpeg) och `KajibaProject` (`shared/project-ui.js`).
  `window.VideoEditor` finns för prov (`addUrl(url, name)` laddar ett klipp utan fildialog och utan
  sökväg, också från en blob-URL; `buildVideo`, `buildGif`, `buildSheet`, `buildWebp`,
  `buildTheora` ger exporten utan att skriva den; `unsaved()`; `ready` löses när starten, med
  projektet ur adressen, är klar).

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
  filkommandona (`Keys.FILES`: Ctrl+O, Ctrl+Shift+O, Ctrl+S, Ctrl+Shift+S, Ctrl+Shift+E, som
  klickar knappen i `BUTTONS`, så en avstängd knapp gör inget) fungerar överallt. Projektrutan (en
  `dialog`) behåller alla tangenter, också mellanslag. Upp och ned hoppar mellan klipp (`Seq.clipEdge`: inne i en övertoning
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
- **All ritning går genom `paintAt`** (förhandsvisning, miniatyrer, exporter, PNG frame), som tar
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
- **Filer genom appen, aldrig `<input type=file>` eller nedladdning** (steg 3 till 5, 2026-11-22):
  Open file är `kajiba.files.open`, en släppt fil får sin sökväg med `kajiba.files.dropped`, och
  varje källa behåller `path` och `sha256` (innehållet som det lästes). Save project kopierar in
  källorna med `projects.copyIn` (med `known` ur projektets project.json och det som kopierats i
  samma sparning) och pekar sedan källan på kopian. Stämmer kopians SHA-256 inte med det som lästes
  har filen ändrats sedan den öppnades: statusraden säger det.
- **Export utan dialog i ett projekt** (`deliver`): `projects.export` i `video/`, aldrig över en fil;
  PNG-filer i `projects.exportFolder` (`frames/<namn>_N`). Utan projekt: `files.saveAs` efter att
  filen byggts (dialogen i huvudprocessen behöver inget klick i närheten), och för PNG-filer
  `files.chooseFolder` + `files.numberedFolder`. Ingenting skrivs över. PNG frame (rutan som visas)
  frågar alltid, med start i projektets `image/` (`projects.folder(namn, 'bloom')`).
- **Osparat** (`unsaved`, `Project.changed`): sekvensen jämförs med den som senast öppnades,
  sparades eller exporterades (`state.mark`, satt av `markSaved`). Klipp öppnade i en tom sekvens är
  inte osparade. `beforeunload` frågar då; huvudprocessen visar Leave eller Stay. Ett e2e-test som
  byter sida sätter `answerLeave(app, 0)` först, så att ingen riktig ruta blir hängande.
- **MP4 matas med YUV i begränsat omfång** (`Yuv.fromRgba`), inte canvasen: Chromes H.264-kodare
  skriver annars fullt omfång utan att märka det (cirka 6 nivåer för ljust, 2026-11-17). `MP4.mux`
  skriver en `colr`-ruta. WebM går på canvasen. Mätt i Chrome; inte mätt om i Kajibas Electron än.
- **Mät en export mot källan i absoluta nivåer:** `node tests/colour-diff.js <källa> <ruta> <export> <ruta>`
  (FFmpeg; fel över 2 nivåer).
- **FFmpeg genom `kajiba.media`** (huvudprocessens `main/ffmpeg.js`): allt som inte är MP4 blir en
  MP4 med `toMp4` innan det läses, och rutantal och takt kommer ur `probe` (exakt; Chromium spelar
  WebM men gissar annars antalet). Ogg Theora matas med varje rutas RGBA ur `paintAt`. Theora lagrar
  en ruta som upprepar den förra som ett tomt paket: ffprobes `nb_read_frames` blir då lägre, så
  provet räknar paket och tittar på bilden med `fps=16` (`tests/projects.e2e.test.js`). Utan FFmpeg
  fungerar allt som förut, och statusraden och Theora-raden säger varför.

## Prova

- `node --test` i den här mappen: enhetstesterna, `tests/cut.e2e.test.js` och
  `tests/projects.e2e.test.js`. `npm test` i roten kör allt.
- **I den riktiga appen, med Playwright** (Claude in Chrome når inte Electron):
  `tests/cut.e2e.test.js` startar Kajiba med `require('../../../tests/helpers/app.js')`, klickar
  `#open-cut`, laddar fixturerna genom `page.evaluate` som byte-lista till en blob-URL och
  `VideoEditor.addUrl` (`tests/` serveras inte till appen), trycker tangenter med
  `page.keyboard.press` och läser `VideoEditor.state`. Skärmbilder: `node tools/shot.js <mapp>
  editors/cut/index.html` i roten (1707 × 912).
- **Filer och projekt i appen:** `tests/projects.e2e.test.js` startar appen med en egen projektmapp
  och svarar huvudprocessens dialoger med `answerDialogs`; det gör filerna det behöver (WebM, AVI)
  med FFmpeg och startar en andra gång utan FFmpeg (PATH utan dess mapp). Släppta filer
  (`kajiba.files.dropped`) är inte provade genom automation: Playwright kan inte släppa en riktig fil
  med sökväg.
- **Mutationstest:** `node ~/.claude/skills/safetynet/mutate.js <worktree> <lista.json> --in editors/cut`
  kopierar hela repot och kör `node --test` här (också e2e-testerna, så fel i `app.js` går att
  plantera); sökvägarna i listan räknas från roten.
- Urklipp ("Copy frame") är inte provat genom automation.

Detaljerna från steg 2 (vad som flyttades, mutationerna): `C:\CKG\apps\kajiba\docs\stage2-cut.md`;
från steg 3 till 5 (filer, projekt, FFmpeg): `C:\CKG\apps\kajiba\docs\stage3-cut.md`.
