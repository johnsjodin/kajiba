# Bloom

Johns bildredigerare i Kajiba, för att piffa upp genererade bilder (porträtt från Forge) utan att
öppna Krita: lager, pensel, beskärning, större duk, och bilden in och ut via urklipp. Hette Image
Editor och var en fristående app (`apps/image-editor`) fram till 2026-11-22. Körs inne i Kajiba,
serverad som `kajiba://app/editors/bloom/index.html` (se Kajibas `CLAUDE.md`): ingen dubbelklickning
och ingen provserver längre. Vanilla JS, ingen build, inga beroenden, klassiska skript (inga
ES-moduler), eftersom node-testerna läser samma filer.

- `src/values.js`: läser det som kommer utifrån: tal ur rutor, hexfärger, filnamn, filtyper; och
  **den enda regeln för osynliga tecken** (`Values.invisible`, också halva teckenpar), som
  `layers.js` och `batch.js` använder.
- `src/layers.js`: ren lagerstack (dokumentet är en storlek och en lista lager, nederst först; lägg
  till, ta bort, duplicera, ordna om, slå ihop, platta till). Pixlarna bor inte här. Ändrar aldrig
  sin indata.
- `src/geom.js`: ren geometri (beskärningsrektangel, skalning med proportioner, utökad duk, zoom och
  panorering, var penseln sätter sina stämplar och vilka pixlar de rör, `dabBox`).
- `src/undo.js`: ångra-historik med minnesgräns. Heter `Undo` och inte `History`, eftersom
  `window.History` redan finns i webbläsaren.
- `src/adjust.js`: ren ljus- och färgmatematik (tabeller per kanal, nyans och mättnad genom HSL) och
  kurvredigerarens geometri.
- `src/select.js`: ren markeringsgeometri: en kontur (en rektangel är fyra punkter), och flytt,
  vridning och skalning som en matris runt konturens mitt.
- `src/matte.js`: ren bakgrundsborttagning (avstånd till nyckelfärgen, flodfyllning från kanten, mjuk
  kant, nyckelfärgen urtagen ur kanten; gissa nyckelfärg; kopiera alfa) och vad den kostar i minne.
- `src/filters.js`: rena filter (pixlar, oskärpa, skärpa, brus med frö, scanlines) och vad de kostar
  i minne (`Filters.bytes`).
- `src/work.js`: de visade ändringar som körs på en egen tråd (filter och bakgrund), som ett anrop
  var (`Work.run`), vad en körning kostar (`Work.bytes`) och gränsen (`Work.LIMIT`). Laddas av både
  sidan och workern.
- `src/filters-worker.js`: workern. Får lagret en gång, sedan körningar; svarar med pixlarna.
- `src/mask.js`: ren maskmatematik: lagrets alfa som svartvit bild och som utskärning; hålet efter
  en lyft mjuk markering (`Mask.hole`); ett penseldrags pixlar ur täckningsmasken (`Mask.tint`).
- `src/batch.js`: ren planering för många filer: vad som behålls, storleken, vad en fil blir eller
  varför den hoppas över (`Batch.fit`), statusraden efteråt (`Batch.summary`), och ett säkert namn
  (`Batch.name`, byggt på `Values.baseName`; också "Save each layer").
- `src/keys.js`: Blooms kortkommandon som tabell (`BLOOM_KEYS`) på `Keys.COMMON` och `Keys.FILES`
  ur `shared/keys.js`, och hjulet som en "tangent" (`BloomKeys.wheel`).
- `src/project.js`: projektfilen (`BloomProject`): vilken fil varje lager får i `layers/`
  (`layerFiles`), `project.json` att skriva (`build`) och läst och kontrollerad (`read`, som rättar
  det som går att rätta och kastar med en mening annars), fingeravtryck som jämförs (`same`), och vad
  statusraden säger om en lagerfil som saknas, ändrats, inte är en bild eller har fel storlek (`note`).
- `src/app.js`: gränssnitt, ritning, verktyg, in och ut. Bara anrop till reglerna ovan; en ny regel
  eller uträkning hör hemma i en ren, testad fil (John: "Clean code ska alltid gälla i alla
  projekt"). `window.ImageEditor` finns för prov (`openUrl(url)` öppnar en bild utan fildialog, också
  en data-URL; `addUrl(url)` lägger den som nytt lager; `buildImage(format, kvalitet)` ger filen utan
  spardialog; `working()` säger om en filterkörning pågår).
- **Laddordningen** (`index.html` och `boot` i `tests/fake-dom.js`, samma ordning):
  `../../shared/keys.js`, `../../shared/session.js` och `../../shared/prints.js` (fingeravtryck,
  `KajibaPrints`) före `../../shared/project-ui.js`, `values.js`
  före `layers.js` och `batch.js` (de tar `Values` när de laddas), `filters.js` och `matte.js` före
  `work.js`, `project.js` efter `batch.js`, `keys.js` före `app.js`. Färgerna kommer ur
  `shared/theme.css`, hjälpsidans stil ur `shared/help.css`.

## Hur det hänger ihop

- **Ingen rullning** (John, 2026-11-17: "Jag vill inte behöva scroll alls"). Lagren ligger i en
  panel till vänster, bilden i mitten, och verktygsgrupperna till höger är fällbara (`details.fold`,
  flera kan vara öppna, läget sparas i `localStorage` under `image-editor-groups`, kvar från det
  gamla namnet så att Johns läge inte tappas). Menyraden är svitens (Kajibas `CLAUDE.md`): File
  (de fem filkommandona, och Export-formatet och kvaliteten under Export), Edit (Undo, Redo, Copy,
  Paste), Image, Canvas, Crop, Many files och Help; Alt+F, E, I, C, R, M, H. Inga fil- eller
  redigeringsknappar i sidhuvudet. Menypanelerna ligger över bildens övre vänstra hörn
  (`#menus .menu-panel`), och Bloom har inte `data-dismiss="outside"`: Crop-menyn ska stå kvar
  medan rektangeln dras i bilden. Högerpanelen hade 717 px i fullt
  fönster; det största paret (Light and colour + Background) behöver 698, mätt som summan av
  gruppernas höjder 200 ms efter att de öppnats. Tre öppna grupper rullar. En ny rad i en grupp ska
  mätas mot det (i Kajibas fönster, inte i Chrome). Reglagen är en rad vardera (`label.slide`).
  Colour balance och Curve delar `name`, så den ena stänger den andra.
- **Varje kontroll har en hovertext, och all text har pil som markör** (John, 2026-11-17, gäller
  hela sviten). `title` sitter på kontrollen eller på etiketten den står i. Varje grupprubrik har en
  hovertext. En ny kontroll utan `title` är ett fel (`~/.claude/skills/uicheck/editors-help-audit.js`).
- **`help.html` förklarar varje kontroll, med exempel och hela arbetsflöden** (John, 2026-11-17).
  Den öppnas med Help-länken sist i sidhuvudet och med F1, i ett eget fönster. `tests/help.test.js`
  håller den i takt med appen: varje knapp, fält, reglage, rullista och kryssruta i `index.html` ska
  ha en post `<dt data-for="id id">Namn, Namn</dt>` med namnen som de står på sidan, hjälpen får inte
  nämna ett id som inte finns, och varje `<span class="ui">` ska vara en text på sidan. **En ny
  kontroll kräver en post i hjälpen.** En kontroll utan synligt namn står i `UNNAMED`; lägg hellre en
  etikett på sidan. Varje påstående i hjälpen ska läsas ur koden eller provas, inte antas.
  `shared/help.css` måste ta tillbaka `html`, `body` och `main` från `styles.css`; använd inte id:t
  `help` eller klasserna `.group`, `.row`, `.note`, `.sub`, `.fold`, `.panel` på hjälpsidan.
  Avsnittet "With the other editors" är samma text i alla tre editorerna.
- **Kortkommandona är en tabell** (`src/keys.js`, John: design.md "Kortkommandon"; Photoshop är
  förlagan). `keydown` frågar `Keys.action(BLOOM_KEYS, ev)` vilken åtgärd det är och avgör sedan
  bara om den gäller där tangenten trycktes (`typing()`, `onControl()`, Enter- och Escape-ordningen,
  Delete bara utan fokus på en kontroll). En kombination gäller exakt: Shift+B är inte B, Ctrl+Shift+S
  sparar inte. `help.test.js` kräver att varje tangent i tabellen står i hjälpens tangentavsnitt
  (som `<kbd>Ctrl</kbd>+<kbd>Z</kbd>`, musen i ord: `<kbd>Alt</kbd>+wheel`) och att varje `<kbd>` där
  finns i tabellen. En ny genväg är alltså en rad i tabellen och en rad i hjälpen.
- **Alt+mushjul ändrar penseln** med samma steg som `[` och `]` (`BRUSH_STEP`, en femtedel per
  hjulsteg); hjulet utan tangent och Ctrl+hjul (en nypning på pekplattan) zoomar runt pekaren;
  Ctrl+Alt+hjul gör ingenting. Ett hjulsteg utan `deltaY` (sidledes) gör ingenting.
- **Mellanslag följer `ev.code`, inte tabellen** (`onSpace`): en nedhållen tangent måste släppas
  vad som än händer med Shift och Ctrl under tiden, annars fastnar panoreringen. `pan` står i
  tabellen för hjälpen och krocktestet. Kurvrutans tangenter (Page Up/Down, pilar, Insert, Delete)
  hör till rutan och står inte i tabellen.
- **Mellanslag är panorering bara när pekaren är över bilden eller ingen kontroll har fokus.** Ett
  klick på ritytan tar fokus från kontrollerna, så Enter, Escape och mellanslag sedan gäller bilden.
- Vänsterpanelens två grupper fälls inte (`div.fold`): att fälla Active layer flyttade dess egen
  rubrik, och med `details` rann lagerlistan ut över gruppen under.
- Kontroller har `--control-border`; `--border` är för rutor och avdelare. Det valda har också en
  fylld yta. Klassen `.group` är upptagen (sidhuvudets `inline-flex`): kolla ett klassnamn mot
  `styles.css` innan det används.
- Beskärningsverktyget öppnar Crop-menyn och stänger den när verktyget läggs ner; Select och Lasso
  gör likadant med Selection, om det var verktyget som öppnade den. Escape stänger en öppen meny
  från ett fält i den och när ingen bild är öppen; annars först när inget annat finns att avbryta.
- **Alla lager är lika stora som duken.** Varje lager är en canvas i `state.pix`, med lagrets id som
  nyckel. En inklistrad bild ritas in mitt på ett nytt lager; det som inte får plats kapas.
- **Ångra bygger på hela tillstånd som delar ögonblicksbilder.** `commit()` tar en kopia av de lager
  som ändrats; tillstånden pekar på samma kopia för lager som inte rörts. `Undo` släpper de äldsta
  stegen över 512 MB eller 100 steg. Att öppna en ny bild är också ett steg.
- **Ett penseldrag samlas för sig och läggs på lagret som en bit**, så opaciteten gäller hela draget.
  Stämplarna hamnar i en grå täckningsmask där den ljusaste vinner (`lighten`), och masken blir
  dragets alfa (`Mask.tint`). Utan det blev en mjuk pensel nästan hård (mätt 2026-11-16).
- **Blandningslägen kräver en egen sammanslagen bild** (`composite()`); samma bild används för spara,
  kopiera och pipetten.
- **Alla knappars avstängda läge sätts på ett ställe**, `renderControls()`. Dragläget hålls i
  `drag`, inte i pekarfångsten.
- **"Visas men är inte tillämpat"**: `adjust` har en `kind`, och tabellen `SHOWN` säger för varje
  sort (colour, matte, filter) hur den räknas ut (`paint`), om den ändrar något, hur den nollställs,
  tas undan och ges tillbaka, och vad statusraden säger. Varje åtgärd som ändrar bilden går genom
  `begin()`, som först tillämpar det visade som ett eget steg (`settleAdjust(true)`). **En hanterare
  som läser ett fält måste läsa det före `begin()` / `beginShown()`**: tillämpningen ritar om fälten
  (hittat två gånger av testerna).
- **Filter och bakgrund räknas ut i en Worker** (John, design.md "Byggordning"), så att sidan aldrig
  fryser och förhandsvisningen ändå är exakt (hela lagret). Sorterna med `offThread` i `SHOWN` går
  genom `runOffThread`; ljus och färg är snabb och räknas i sidan. `adjust.doneFor` är inställningarna
  (som JSON) vars resultat ligger i `adjust.out`: bara när de skiljer sig från de nuvarande räknas
  något ut. **En nyare inställning kastar den pågående körningen** genom att stänga workern och
  starta en ny (en körning går inte att avbryta inifrån); svar från en gammal körning släpps
  (`job`). **Apply och Enter väntar** på körningen (sidan är upptagen, `state.busy`, och inget annat
  kan ändras under tiden); **Apply på vägen in i en annan åtgärd** (`showAdjust(false, true)`) räknar
  ut i sidan direkt, eftersom anroparna är synkrona. Workern släpps när det visade tar slut, varje
  ställe som sätter `adjust = null` anropar `stopWorker()`. Går ingen worker att starta, eller går
  den sönder, räknas allt i sidan som förut.
- **Minnesspärren:** före en filter- eller bakgrundskörning räknas minnet ut (`Work.bytes`: det
  sorten håller samtidigt, plus fyra kopior av lagret) och en körning över `Work.LIMIT` (2 GiB) vägras
  med ett felmeddelande; reglaget går tillbaka. Oskärpa på 8192 × 8192 behöver 4 GiB (granskningen
  mätte 4 till 5 GB), och slut på minne i renderaren kraschar sidan med osparat arbete. Gränsen
  släpper igenom oskärpa och skärpa till cirka 5800 × 5800, pixlar till cirka 6700 × 6700, brus,
  scanlines och bakgrund i alla storlekar; hjälpens Limits säger detsamma. En ny tung sort är en ny
  rad i `Work.KINDS` med sin `bytes`.
- **En visad ändring inom en mjuk markering blandas med lagret som det var** (`drawAdjust`): lagret
  med markeringen urskuren, plus den ändrade bilden beskuren till markeringen (`lighter`).
- **Bakgrundsborttagningen sprider sig bara genom pixlar inom toleransen**; den mjuka konturen gäller
  de två pixlarna närmast det borttagna (första versionen åt upp ett vitt förkläde; lärdom: mät en
  yta, inte en punkt). En figur som når bildens kant i bakgrundens färg läcker ändå, därför är
  standardtoleransen 3. Kanten räknas ut som en blandning (`rimAlpha`); tre pixlars sökning gav
  under 5 % till och är inte värt risken.
- **Nyckelfärgen gissas bara när användaren ber om det** (första ändringen för en bild, eller From
  the border), aldrig under ritningen, och behålls efter Apply. Gissningen kräver att färgen täcker
  en fjärdedel av kanten. Ett ångra-steg till en annan bild sätter `matteAuto`.
- Panelerna (`.panel`) är `position: relative` så att `.visually-hidden` stannar i panelen.
- En canvasbakgrund i CSS med en ogenomskinlig gradient täcker `background-color`: sätt
  `background-image: none` för färgrutan.
- **Filer och projekt går genom Kajiba** (`window.kajiba`, `main/preload.js`; etapp 3 till 5): Open
  file med `files.open` (sökvägen följer med som `state.source`, som ångra bär), ett släppt fils
  sökväg med `files.dropped`, Export med `projects.export` i projekt och `files.saveAs` utan, Many
  files och Save each layer utan projekt med `files.chooseFolder` + `files.writeNew`. Inget skrivs
  någonsin över: huvudprocessen numrerar ett taget namn. Ingen File System Access, inga nedladdningar.
  Urklippet går som förut.
- **Projektet** (design.md "Projektmappen"): Save project skriver varje lager som PNG i
  `image/layers/` (`projects.writeFile`, ersätts vid varje sparning), sedan `project.json` med
  fingeravtryck (SHA-256 räknas i sidan med `crypto.subtle`: `projects.check` tar inte en sökväg i
  `layers/`), sedan `projects.prune`. Källbilden kopieras inte in (designen: den ligger orörd i
  Forges mapp); dess sökväg står i `project.json`. Open project bygger dokumentet igen som ett
  ångra-steg (`replaceDocument`, samma väg som Open); en lagerfil som saknas, ändrats, inte är en bild
  eller har fel storlek sägs i statusraden och lagret blir tomt eller som filen är nu, och då räknas
  bilden som osparad. Projektet bor i sidans adress (`KajibaProject`); öppnad från startsidan med
  `?project=` öppnas dess bild direkt, annars kommer Bloom bara ihåg projektet. Save project as till
  ett annat projekt som redan har en bild frågar först (`Session.asksBeforeReplace`), i svitens ruta
  i sidan (`KajibaProject.askReplace`, samma i alla tre editorerna; aldrig en systemdialog).
  Open projects ångra-steg bär `crossing` (`Session.crossing(från, till)`), och ångra och gör om
  sätter projektet efter det (`Session.projectUndone`/`projectRedone`, `followProject`): utan det
  skrev Ctrl+S efter en ångra in fel bild i det öppnade projektet (UX-granskningen 2026-11-22). Hela sparningen och
  öppningen sker med `state.busy`, så inget ändras under tiden.
- **Ctrl+S är Save project** (John), och den färdiga bilden är Export (Ctrl+Shift+E). Export och
  Copy räknas som sparat för `unsaved()`, som Save gjorde förut; Save project gör det också.
- **"Save each layer"** skriver aldrig över: i ett projekt i dess `image/`, utan projekt i en mapp
  som väljs först. Filen heter som lagret (`Batch.layerBase`); bara ett lager med ett namn appen
  själv gav (`Layer N`, `Mask`, `Pasted image`, listan `OWN_NAMES`) får bildens namn framför. Save
  mask går samma väg som Export.
- **Many files** fungerar utan öppen bild och delar format och kvalitet med Export. Mappen väljs
  först, också i ett projekt; varje fil skrivs så fort den är klar (`sink`). Filerna väljs fortfarande
  med `<input type=file>` (de läses först när de görs om, inte alla på en gång).
- **Markeringen** är `state.sel` (`{ points, feather }` eller null), ritad till en maskcanvas
  (`selMask()`). Den är inget ångra-steg; ett steg som flyttat den bär `selBefore`/`selAfter`.
  **Flytta, vrida, skala det markerade** är ett andra visat läge (`xform`). **Hålet efter det lyfta
  skärs bara där markeringen är hel** (`Mask.hole`), annars blev det en halvgenomskinlig söm.
- **Penselns markör ritar Bloom själv** (`brushCursor`, `drawBrushCursor`): med Brush och Eraser
  döljs systemets markör över bilden och ringen och ett kors ritas kring samma skärmpunkt. Windows
  eget hårkors satt en punkt nedåt höger om ringens mitt vid 150 % (John, 2026-11-22; ringen var
  uppmätt rätt). Där ett drag inte ändrar något (`Select.paints`: utanför markeringen, ett dolt
  lager) är markören not-allowed och ingen ring ritas (`tests/cursor.e2e.test.js`).
- **Markeringen är konturer** (`state.sel = { rings, feather }`, fylls jämn-udda: en kontur i en
  annan är ett hål). Rektangel och Lasso är en kontur; Wand ger flera (`Select.outline` spårar en
  mask längs pixlarnas kanter, `Select.rasterize` tillbaka, `Select.combine` för Shift och Alt).
- **Verktygsgrupper** (John, 2026-11-22): Paint (Brush, Bucket) och Select (Select, Lasso, Wand) är
  en knapp med senast valda verktyget plus en utfällning (`details.tool-more`, i `MENUS`, stängs vid
  klick utanför). Inställningsraden visar penselns eller Wand/Buckets (Tolerance, Contiguous),
  aldrig båda: raden har inte plats. W och G som i Photoshop.
- **Wand och Bucket** tar området av liknande färg på det aktiva lagret (`Select.similar`, samma
  toleransskala som Background); Bucket fyller det solitt (`Adjust.fillArea`) inom markeringen.
- **Flatten colours** (Filters, John 2026-11-22: genererade bilder har "arton nyanser av svart"):
  `Filters.flatten`, tolerans 0–50 på Backgrounds skala, efter Pixel size. Grupperna sås efter
  täthet (punkter i ett litet färgområde), inte exakt färg: annars vann en kontur av ett enda grått
  över ett brusigt svart (fångat av ett prov). "Keep the outlines smooth" (`edges`): en punkt där
  minst hälften av grannarna liknar den är yta; en fjärdedel eller färre är kontur och lämnas.
  Prövat på Johns bilder: den rosa med brusig grön bakgrund gick från 14,5 till 22,1 % borttaget
  med Background; Ada (vit bakgrund, vitt förkläde mot kanten) ändrades inte, hennes problem är
  läckaget, inte brus. Mjuka övergångar får synliga band. I Kajibas fönster (1707 × 912) är det
  tätaste paret grupper Background + Filters, med 96 px kvar (mätt 2026-11-22).
- **Edit > Invert och Fill** (fyller med penselns färg; John, 2026-11-22) är `Adjust.invert` och `Adjust.fill`
  (Keep the shape behåller varje pixels alfa) genom `changeLayer`, och blandas in i markeringen med
  `putWithin`, samma väg som Light and colour. De ligger i Edit-menyn för att högerpanelen inte har
  plats för en rad till.
- **Compare (H) är bara en blick** (`peek`); allt som arbetar på bilden släcker den först.
- **Masken är det aktiva lagrets alfa**; "New mask layer" är ett vanligt lager med namnet Mask.
- Reset all går att ta tillbaka med Redo tills något annat görs (`droppedAdjust`). En åtgärd som inte
  har något att göra får inte tillämpa det visade på vägen: kontrollera först, anropa sedan
  `settleAdjust(true)`.
- **Merge down kräver att båda lagren syns** (`mergeable()`). **Delete och Backspace rör bilden bara
  när ingen kontroll har fokus** (`onControl`). Windows-namnen (`Values.reserved`) prövas på delen
  före första punkten.
- **Varning vid stängning:** `unsaved()` jämför historikens nuvarande steg med det som senast
  öppnades, sparades i projektet, exporterades eller kopierades ut (`state.savedEntry`). I Kajiba blir varningen en riktig
  fråga, Leave eller Stay.
- **JPEG har ingen genomskinlighet** och läggs på vitt. WebP med kvalitet 100 är förlustfri.
- Ett lagers canvas och dess ögonblicksbild kan skilja ±1 på halvgenomskinliga pixlar (kopiering
  mellan canvasar avrundar): jämför mot ögonblicksbilden. En helt genomskinlig pixel behåller ingen
  färg i en canvas.
- Mätt: 1024 × 1024 i Chrome 2026-11-17: bakgrund 0,1 s, oskärpa 0,6 s, alla filter 0,7 s. 4096 ×
  4096 i Kajiba 2026-11-22: oskärpa 20 i workern 7 s, och under tiden 1678 bildrutor och som längst
  16 ms mellan två uppgifter i sidan (`tests/bloom.e2e.test.js`).

## Prov

- `node --test` i `editors/bloom` (cirka 40 s, och 45 s till för e2e-testet) och `npm test` i
  Kajibas rot. Allt på
  engelska i kod och UI, inga em-dashes i det som visas.
- `tests/app.test.js` kör hela `src/app.js` mot en låtsas-webbläsare, `tests/fake-dom.js`: element ur
  id:na i `index.html`, och canvas som håller riktiga pixlar för det enkla (pixeldata, kopiering, en
  "avkodad bild" med ett eget mönster per pixel) men inte ritar former, skalar, vrider, blandar eller
  gör blur. Penseldrag, vridning, mjuk kant och hålet efter en mjuk markering syns alltså inte där;
  reglerna bakom dem är testade för sig, resten provas i appen. Ett nytt id i `index.html` finns där
  av sig självt; ett nytt webbläsar-API måste läggas till i `fake-dom.js`. Låtsas-canvasen släpper
  bara igenom namn som en riktig 2D-kontext har (`CONTEXT_2D`). `blobs.type` låtsas att ett format
  inte kan skrivas. En bildfil där är byte som bär storleken och pixlarna (`encodePicture`), så att
  ett sparat projekt går att öppna igen med samma pixlar.
- **Låtsas-Kajiba** (`fakeKajiba` i `fake-dom.js`): `window.kajiba` med samma anrop och en disk i
  minnet (`kajiba.put`, `get`, `list`, sökvägar med `/`, projekten i `/projects`). Dialogerna svarar
  med `kajiba.answers` (`open`, `folder`, `save`; null är Cancel), `failWrite(name)` får en skrivning
  att gå fel, `calls` listar anropen. Projektrutan är `project` (`current`, `choices`, `asked`) och
  ersättningsrutan (`KajibaProject.askReplace`) svarar med `confirms.answer` och lägger rubriken i
  `confirms.asked`. SHA-256 svarar direkt (nodes egen går på en annan tråd,
  och testerna räknar varv, inte tid). Filer och projekt provas i `tests/project-app.test.js`.
- **Låtsas-workern kör `src/filters-worker.js` själv**, i samma tråd: svaret kommer direkt. Med
  `workers.hold` väntar meddelandena i `workers.queue` tills `workers.release()`, så att ett test kan
  ändra en inställning medan en körning pågår; `workers.crash` får den att gå sönder,
  `workers.broken` gör att ingen kan startas, och `dom.globals.Worker = undefined` (i `setup`) tar
  bort den helt. `boot(setup, replace)` byter ut ett skript (`{ Work: { ...Work, LIMIT } }`) för att
  prova spärren på en liten bild.
- **I den riktiga appen:** `tests/bloom.e2e.test.js` startar Kajiba under Playwright
  (`tests/helpers/app.js` i roten), klickar `#open-bloom` och öppnar en bild gjord på en canvas med
  `ImageEditor.openUrl(dataUrl)`. Svara Leave (`answerLeave`) innan appen stängs när bilden är
  osparad, annars väntar stängningen på frågan i minuter. `node tools/shot.js` i roten ger
  skärmbilder. `KAJIBA_SKIP_E2E=1` hoppar över e2e-testet.
- **I ett dolt eller släckt fönster står `requestAnimationFrame` nästan still**: mät att sidan lever
  med uppgifter (en `MessageChannel` som skickar till sig själv), inte med bildrutor.
- **Mutationstest** (`~/.claude/skills/safetynet/mutate.js`) kopierar bara den här mappen, men
  testerna når `../../shared/keys.js`: sätt `TEMP` och `TMP` till en mapp `<x>/editors` där
  `<x>/shared/keys.js` finns, och `KAJIBA_SKIP_E2E=1`.
- Urklippet går inte att prova genom automation. Kajibas dialoger går: `answerDialogs` i
  `tests/helpers/app.js` svarar dem i huvudprocessen (`tests/bloom-files.e2e.test.js`).
- **Efter varje etapp körs `uicheck` och `codecheck`** (John, 2026-11-16), innan etappen räknas som
  klar. Claude in Chrome når inte Kajiba: UI-agenten provar genom Playwright och `tools/shot.js`, och
  får `ImageEditor.openUrl` i sin brief. Rapporterna läggs i Kajibas `docs/` med kopia i arkivet.
- **Vid en egen genomgång:** börja på den tomma sidan (där är nästan allt avstängt), och ett
  påstående om alla (alla par av grupper, alla lägen) kräver att alla finns med i mätningen.

Planen för sviten: Kajibas `docs/design.md` (kopia i `C:\docs-archive\CKG\kajiba\`). Den gamla
planen för Image Editor ligger i `C:\docs-archive\CKG\image-editor\`.
