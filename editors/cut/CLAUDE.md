# Cut

Videoeditorn i **Kajiba** (hette Video Editor): korta klipp från bild-till-video-modeller (Wan) ihop,
trimma, vänd baklänges, plocka ut rutor, exportera video, animerad bild eller spritesheet. Vanilla
JS, ingen build, klassiska skript (inga ES-moduler) som hittar varandra som globaler. Körs bara inne
i Kajiba, som `kajiba://app/editors/cut/index.html`.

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
  `changed` avgör om sekvensen är osparad. Gränserna (fart, hold, fade, färg) läser den ur `Seq` och
  `Colour`, inga egna kopior.
- `src/opening.js`: hur en fil öppnas: när en video går genom FFmpeg (`plan`: allt som inte är MP4,
  när FFmpeg finns och filen har en sökväg; `retry`: en MP4 som Chromium inte spelar), rutantalet ur
  `kajiba.media.probe` (`header`), texterna om det, dialogens filter, och vilket projekt en
  project.json i projektmappen hör till (`projectOf`).
- `src/settings.js`: Forges text om hur klippet gjordes, till nycklar och värden.
- `src/yuv.js`, `src/mp4.js`, `src/webm.js`, `src/gif.js`, `src/webp.js`: kodning och containrar,
  egen kod, provad mot FFmpeg och Chromes `ImageDecoder`.
- `src/clip-form.js`: reglerna för **Create** (Wan 2.2 gör klipp av en bild; Kajibas `docs/cut-generate.md`): storlekar och former,
  längd i rutor, tiden, vad raden över bilden säger, vad som hindrar Generate, och hur ett försök tar ett annats plats (`swap`).
- `src/create.js`: Creates panel, jobbet och raden med försök. Det når sekvensen bara genom det `app.js` ger `CutCreate.attach`
  (läs, lägg till, byt), så att ångra, minnet och uppspelningen har ett hem.
- `src/app.js`: DOM, inläsning, uppspelning, export, tangentbord, projekt. Bara anrop till filerna
  ovan, till `shared/` (`Session.elsewhere` säger vilken editor ett ljud eller en bild hör till),
  `window.kajiba` (filer, projekt, FFmpeg) och `KajibaProject` (`shared/project-ui.js`).
  `window.VideoEditor` finns för prov (`addUrl(url, name)` laddar ett klipp utan fildialog och utan
  sökväg, också från en blob-URL; `buildVideo`, `buildGif`, `buildSheet`, `buildWebp`,
  `buildTheora` ger exporten utan att skriva den; `unsaved()`; `ready` löses när starten, med
  projektet ur adressen, är klar).

## Regler

- **`app.js` går inte att ladda i node** (svitens regel om logik): en regel i en ren fil testas med
  exakta förväntade värden.
- **Ett nytt skript läggs i `index.html` efter skripten det använder**, och `app.js` sist.
  `tests/page.test.js` håller det: varje fil i `src/` laddas en gång, en fil som gör
  `root.X || require(...)` laddas efter den, och varje global i `app.js`:s `/* global */` finns.
- **Kortkommandona** (`CutKeys.TABLE`, svitens regel): handlaren avgör efter `Keys.action` om
  tangenten får tas här: ett sifferfält behåller pilar, Home, End, Delete, bokstäver och Ctrl+Z/Y; en rullista pilar och bokstäver;
  mellanslag går till play/stop utom i en kryssruta, rullista eller rubrik med tangentbordsfokus
  (egen lyssnare i capture-fasen); F1 och filkommandona (`Keys.FILES`: Ctrl+O, Ctrl+Shift+O, Ctrl+S,
  Ctrl+Shift+S, Ctrl+Shift+E, som klickar knappen i `BUTTONS`, så en avstängd knapp gör inget)
  fungerar överallt. Projektrutan (en `dialog`) behåller alla tangenter, också mellanslag. Upp och
  ned hoppar mellan klipp (`Seq.clipEdge`: inne i en övertoning är klippet som tonar in det
  aktuella), Delete tar bort klippet, Ctrl+Y och Ctrl+Shift+Z gör om.
- **Hovertexterna testas också mot tabellen** (`tests/help.test.js`): en knapp i `BUTTONS` slutar
  sin `title` med `CutKeys.hint` och dess post i hjälpen nämner tangenterna, ingen annan `title`
  nämner en tangent, och tangentavsnittet nämner ingen tangent utanför tabellen (utom Enter). En ny
  genväg kräver alltså också hovertext. `shared/help.css` lägger hjälpens text i en kolumn.
- **Enter i ett sifferfält tillämpar det** (Frame rate, trim, fade, beskärning, via `change`), utom
  Hold-fältet, som väntar på knappen.
- **Raden under bilden (`#help`) är en rad** i Johns fönster (sidan 1707 × 889); en andra rad tar 17 px
  från bilden. E2e-testet mäter det.
- **Verktygskolumnen rullar inte** (svitens regel): efter en ändring i `#tools` mäts varje öppen
  grupp gånger varje exportformat. Nya verktyg per klipp läggs som en fällbar grupp
  (`<details class="group" name="clip-tools">`, en öppen åt gången), inte i en meny (John,
  2026-11-17). Färgmatchningen är därför en kryssruta i "Fade and colour", och raden under
  fade-fältet högst två rader.
- **Create** byter bara högerkolumnen; klipplistan, bilden, remsan och alla tangenter utom I och O (Trim syns inte där) är Edits.
  Ett jobb sätter inte `state.busy`: man kan klippa och spela medan ett klipp görs. Försöken som visas står i `heldSources`, annars
  släpps rutorna för dem som inte är med i sekvensen. Det som ritas om utan att användaren gjort något går genom `renderBehind`, som
  låter rutan man skriver i vara: `renderAll` skriver om Trim. "Being made" ligger bredvid remsan (`#strip-coming`), aldrig i den: remsans
  bredd är sekvensen, och en plats i den räknas ur pekarens läge.
- **Ett textfält (`#cg-prompt`) och ett reglage behåller sina tangenter** (`typing`, `wantsSpace`, och ångra i textfältet).
- **Tre kolumner:** klippen, bilden, verktygen för det valda klippet. Bara kliplistan rullar.
- **Utseendet** (svitens, se Kajibas `CLAUDE.md`): grunden och grupperna (`.fold`, `.fold-head`,
  `.pick-list`) är `shared/base.css`, `styles.css` bara Cuts eget. Klippknapparna och Trims knappar är
  ikoner i gruppens rubrikrad (`ic-only`, namnet kvar som text); Play-knappens namn och ikon sätts av
  `showPlaying`. Beskärningsramen i bilden ritas i temats `--accent`.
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
- **Filer** (svitens regel): Open file är `kajiba.files.open`, en släppt fil får sin sökväg med
  `kajiba.files.dropped`, och varje källa behåller `path` och `sha256` (innehållet som det lästes). Save project kopierar in källorna med
  `projects.copyIn` (med `known` ur projektets project.json och det som kopierats i samma sparning)
  och pekar sedan källan på kopian. Stämmer kopians SHA-256 inte med det som lästes har filen
  ändrats sedan den öppnades: statusraden säger det.
- **Ett projekt som öppnats med klipp utelämnade** (`Project.leftOutOf`) räknas som osparat, och
  Save project in i det frågar först (`Project.dropsClips`, svitens ruta); annars skrivs
  `project.json` om utan de klippen.
- **Export** (svitens regel, `deliver`): i ett projekt till `video/`, PNG-filer i
  `projects.exportFolder` (`frames/<namn>_N`). Utan projekt byggs filen före `files.saveAs` (dialogen
  i huvudprocessen behöver inget klick i närheten), och PNG-filer går till `files.chooseFolder` +
  `files.numberedFolder`. PNG frame (rutan som visas) frågar alltid, med start i projektets `image/` (`projects.folder(namn, 'bloom')`).
- **Osparat** (`unsaved`, `Project.changed`): sekvensen jämförs med den som senast öppnades,
  sparades eller exporterades (`state.mark`, satt av `markSaved`). Klipp öppnade i en tom sekvens är
  inte osparade. Kajibas ruta frågar då innan det lämnas (`KajibaLeave`, svitens regel).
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
- `tests/cut.e2e.test.js` startar Kajiba med `launch()` ur `tests/helpers/app.js`, klickar
  `#open-cut`, laddar fixturerna genom `page.evaluate` som byte-lista till en blob-URL och
  `VideoEditor.addUrl` (`tests/` serveras inte till appen), trycker tangenter med
  `page.keyboard.press` och läser `VideoEditor.state`. Skärmbilder: `node tools/shot.js <mapp>
  editors/cut/index.html` i roten.
- **Create:** `tests/create.e2e.test.js` mot stand-in-ComfyUI:n med `--wan` (utan den saknas Wans filer). Det riktiga Wan provas för hand,
  på Johns ord: det tar hans grafikkort.
- **Filer och projekt i appen:** `tests/projects.e2e.test.js` startar appen med en egen projektmapp
  och svarar huvudprocessens dialoger med `answerDialogs`; det gör filerna det behöver (WebM, AVI)
  med FFmpeg och startar en andra gång utan FFmpeg (PATH utan dess mapp).
- **Inte provat genom automation:** släppta filer (`kajiba.files.dropped`; Playwright kan inte släppa
  en riktig fil med sökväg) och urklipp ("Copy frame").
- **Mutationstest** (svitens kommando) kör också e2e-testerna, så fel i `app.js` går att plantera.

Historik: `docs/session-log/`, `docs/stage2-cut.md` (steg 2: vad som flyttades, mutationerna) och
`docs/stage3-cut.md` (steg 3 till 5: filer, projekt, FFmpeg) i Kajibas rot.
