# Image Editor

Johns lilla bildredigerare för att piffa upp genererade bilder (porträtt från Forge) utan att öppna
Krita: lager, pensel, beskärning, större duk, och bilden in och ut via urklipp. Syskon till
`apps/audio-editor` och `apps/video-editor` och byggd likadant: vanilla JS, ingen build, inga
beroenden, bara Chromium. Öppnas genom att dubbelklicka `index.html`, därför klassiska skript (inga
ES-moduler, inget `fetch` i appens egna flöden).

- `src/layers.js`: ren lagerstack (dokumentet är en storlek och en lista lager, nederst först; lägg
  till, ta bort, duplicera, ordna om, slå ihop, platta till). Pixlarna bor inte här. Inga
  webbläsar-API:er; körs i node-testerna. Ändrar aldrig sin indata.
- `src/geom.js`: ren geometri (beskärningsrektangel, skalning med proportioner, utökad duk, zoom och
  panorering, var penseln sätter sina stämplar längs ett drag).
- `src/values.js`: läser det som kommer utifrån: tal ur rutor, hexfärger, filnamn, filtyper.
- `src/undo.js`: ångra-historik med minnesgräns. Heter `Undo` och inte `History`, eftersom
  `window.History` redan finns i webbläsaren.
- `src/adjust.js`: ren ljus- och färgmatematik på RGBA-byte (ljusstyrka, kontrast, färgbalans och
  kurvor som tabeller per kanal; nyans och mättnad per pixel genom HSL) och kurvredigerarens
  geometri (träffa, lägga till, flytta, ta bort punkter).
- `src/select.js`: ren markeringsgeometri: en markering är en kontur (lista punkter; en rektangel är
  fyra), och flytt, vridning och skalning är en matris runt konturens mitt.
- `src/matte.js`: ren bakgrundsborttagning: avstånd till en nyckelfärg, flodfyllning från bildens
  kant, mjuk kant, nyckelfärgen urtagen ur halvgenomskinliga pixlar; gissa nyckelfärg ur kanten;
  kopiera ett lagers alfa till ett annat.
- `src/filters.js`: rena filter: pixlar, oskärpa (tre lådfilter åt varje håll på förmultiplicerade
  värden), skärpa (oskarp mask), brus med frö, scanlines.
- `src/mask.js`: ren maskmatematik: ett lagers alfa som svartvit bild, och som utskärning ur ett
  annat lager.
- `src/batch.js`: ren planering för många filer: vilken del av en bild som behålls, vilken storlek
  den får, och ett säkert filnamn som inte krockar (`Batch.name`, också använd av "Save each layer").
- `src/app.js`: gränssnitt, ritning, verktyg, in och ut. `window.ImageEditor` finns för prov från
  konsolen (`openUrl(url)` öppnar en bild utan fildialog, `addUrl(url)` lägger den som nytt lager,
  `buildImage('png' | 'jpeg' | 'webp', kvalitet)` ger filen utan spardialog).

## Hur det hänger ihop

- **Ingen rullning** (John, 2026-11-17: "Jag vill inte behöva scroll alls"). Lagren ligger i en
  panel till vänster, bilden i mitten, och verktygsgrupperna till höger är fällbara (`details.fold`,
  flera kan vara öppna, läget sparas i `localStorage`). Det som gäller hela bilden (Image, Canvas,
  Crop, Many files) är menyer i sidhuvudet (`details.menu`, en i taget) som fäller ut en liten
  panel över vyns övre vänstra hörn. Högerpanelen har 717 px i fullt fönster (1707 × 791); det
  största paret (Light and colour + Background) behöver 698, mätt som summan av gruppernas höjder
  200 ms efter att de öppnats (en mätning direkt ger gamla värden, och Chromes felsökningsrad
  krymper fönstret). Tre öppna grupper rullar. En ny rad i en grupp ska mätas mot det. Reglagen
  är en rad vardera (`label.slide`). Colour balance och Curve delar `name`, så den ena stänger den
  andra.
- **Varje kontroll har en hovertext, och all text har pil som markör** (John, 2026-11-17, gäller
  hela sviten). `title` sitter på kontrollen eller på etiketten den står i (ett reglage ärver sin
  etiketts). Varje grupprubrik har en hovertext som säger vad gruppen är till för; grupperna har
  inte plats för fler rader. En ny kontroll utan `title` är ett fel: mät med
  `~/.claude/skills/uicheck/editors-help-audit.js`, på den tomma sidan och med en bild öppen.
- **`help.html` förklarar varje kontroll, med exempel och hela arbetsflöden** (John, 2026-11-17; planen
  i `C:\CKG\docs\editor-help-plan.md`, Video Editor är förlagan). Den öppnas med Help-länken sist i
  sidhuvudet och med F1 (också utan bild och från ett fält), i ny flik, och får rulla. `tests/help.test.js`
  håller den i takt med appen: varje knapp, fält, reglage, rullista och kryssruta i `index.html` ska
  ha en post `<dt data-for="id id">Namn, Namn</dt>` med namnen som de står på sidan, hjälpen får inte
  nämna ett id som inte finns, och varje `<span class="ui">` ska vara en text på sidan. **En ny
  kontroll kräver alltså en post i hjälpen**, annars är `npm test` rött. En kontroll utan synligt
  namn står i testets lista `UNNAMED` (i dag kvalitetsrutan och hexrutan, som heter efter sin
  `aria-label`); lägg hellre en etikett på sidan än ett namn till i listan. Lagerlistans rader byggs
  i koden och beskrivs i löptexten under Layers. Varje påstående i hjälpen ska läsas ur koden eller
  provas, inte antas. `help.css` är Video Editors, och måste ta tillbaka `html`, `body` och `main`
  från `styles.css` (annars fyller sidan fönstret utan att rulla och texten läggs i appens rad av
  paneler); använd inte id:t `help` eller klasserna `.group`, `.row`, `.note`, `.sub`, `.fold`,
  `.panel` på hjälpsidan, de är appens. Avsnittet "With the other editors" är samma text i alla tre
  apparna.
- Vänsterpanelens två grupper fälls inte (`div.fold`): att fälla Active layer flyttade dess egen
  rubrik 182 px. Lagerlistan rullar inom sig; med `details` hamnade Chromes `::details-content`
  mellan flex-föräldern och listan, och listan rann ut över gruppen under (UI-granskaren, 11 lager).
- Kontroller har `--control-border` (3,4 till 3,7:1 mot det de står på); `--border` är för rutor och
  avdelare. Det valda (verktyg, öppen meny, aktivt lager) har också en fylld yta.
- Beskärningsverktyget öppnar Crop-menyn och stänger den när verktyget läggs ner; Select och Lasso
  gör likadant med Selection, om det var verktyget som öppnade den. Escape stänger en öppen meny
  från ett fält i den och när ingen bild är öppen; annars först när inget annat finns att avbryta.
- Klassen `.group` var redan upptagen (sidhuvudets `inline-flex`) och la de nya grupperna på
  bredden: kolla ett klassnamn mot `styles.css` innan det används.
- **Alla lager är lika stora som duken.** Varje lager är en canvas i `state.pix`, med lagrets id som
  nyckel. En inklistrad bild ritas in mitt på ett nytt lager; det som inte får plats kapas.
- **Ångra bygger på hela tillstånd som delar ögonblicksbilder.** Efter varje åtgärd tar `commit()`
  en kopia av de lager som ändrats; tillstånden i historiken pekar på samma kopia för lager som
  inte rörts. `Undo` räknar varje kopia en gång och släpper de äldsta stegen över 512 MB eller 100
  steg. Att öppna en ny bild är också ett steg, så ångra tar tillbaka den förra.
- **Ett penseldrag samlas för sig och läggs på lagret som en bit**, så opaciteten gäller hela draget
  hur det än korsar sig självt. Stämplarna hamnar i en grå täckningsmask där den ljusaste vinner
  (`lighten`), och masken blir dragets alfa. Utan det blev en mjuk pensel nästan hård, eftersom
  stämplarna byggde på varandra (mätt 2026-11-16).
- **Blandningslägen kräver en egen sammanslagen bild** (`composite()`): ritas lagren rakt på vyn
  blandas de med rutmönstret. Samma bild används för spara, kopiera och pipetten.
- **Alla knappars avstängda läge sätts på ett ställe**, `renderControls()`, som körs efter varje
  ändring. Dragläget hålls i variabeln `drag`, inte i pekarfångsten (syntetiska pekhändelser går
  inte att fånga).
- **Ljus och färg visas direkt men är inte en del av lagret förrän det tillämpas.** Medan ändringen
  bara visas håller `adjust` lagret som det var (`source`), och lagrets canvas visar resultatet.
  Varje åtgärd som ändrar bilden går genom `begin()`, som först tillämpar det visade som ett eget
  ångra-steg (`settleAdjust()`); ångra släpper det i stället. `commit()` har ett skyddsnät som
  bakar in en kvarglömd ändring i steget, men det ska aldrig behövas. **En hanterare som läser ett
  fält måste läsa det före `begin()`**: tillämpningen ritar om fälten (namn, opacitet och
  blandningsläge tappades så, hittat av testerna 2026-11-16).
- **"Visas men är inte tillämpat" är generellt** sedan etapp 4: `adjust` har en `kind`, och tabellen
  `SHOWN` säger för varje sort (colour, matte, filter) hur den ritas, om den ändrar något, hur
  inställningarna nollställs, tas undan och ges tillbaka, och vad statusraden ska säga. En ny
  panel av samma slag är en ny rad i `SHOWN` och ett anrop till `adjustChanged(kind)`; börja
  hanteraren med `beginShown(kind)` och läs fältets värde FÖRE det (samma fälla som i etapp 2,
  hittad igen av testerna i etapp 4).
- **En visad ändring inom en mjuk markering blandas med lagret som det var**: lagret med
  markeringen urskuren, plus den ändrade bilden beskuren till markeringen (`lighter`). Att lägga
  den ena över den andra fungerar inte för ändringar som gör pixlar genomskinliga.
- **Bakgrundsborttagningen sprider sig bara genom pixlar inom toleransen**; den mjuka konturen
  gäller de två pixlarna närmast det borttagna. Första versionen spred sig genom allt inom
  tolerans + mjukhet och åt upp ett vitt förkläde på vit bakgrund (UI-granskaren såg det; min
  mätpunkt mitt på förklädet höll). Lärdom: mät en yta, inte en punkt.
- **En figur som når bildens kant och har bakgrundens färg där läcker ändå**: kanten är där
  flodfyllningen börjar. På provbilden gick förklädets skuggor med vid tolerans 5 (sett med
  skärmen på 2026-11-17; nattens kontroll missade det), så standardvärdet är 3. Vid 1 till 4
  försvinner bara små bitar längst ner. Botemedlet för användaren är en markering.
- **Kanten runt figuren räknas ut som en blandning** (`rimAlpha` i `matte.js`): pixeln närmast
  det borttagna, och den bakom om den första tonades, får sin alfa ur var den ligger på linjen
  mellan nyckelfärgen och en renare granne inom två pixlar. Utan det blev en mörkgrön rand kvar
  runt svart hår på grön bakgrund (4982 grönstuckna pixlar, 1110 efter; mätt 2026-11-17). Det
  som återstår är grönt som modellen ritat in bredare än två pixlar. Tre pixlars sökning och
  lösare linjekrav gav under 5 % till och är inte värt risken.
- Panelerna (`.panel`) är `position: relative` för att den dolda hjälptexten (`.visually-hidden`) ska stanna i
  panelen. Utan det blev hela sidan 700 px för hög och gick att rulla.
- **Nyckelfärgen gissas bara när användaren ber om det** (första ändringen för en bild, eller From
  the border), aldrig under ritningen, och behålls efter Apply. Gissningen kräver att färgen täcker
  en fjärdedel av hela kanten; annars vägras den (annars togs klänningens svarta nederkant som
  "bakgrund" efter en första borttagning).
- En canvasbakgrund i CSS med en ogenomskinlig gradient täcker `background-color`: färgrutan visade
  aldrig färgen förrän `background-image` sattes till `none`. Testerna såg bara stilvärdet.
- "Save each layer" väljer mapp först, läser vad som finns i den och skriver aldrig över. Filen
  heter som lagret (`Batch.layerBase`); bara ett lager som har kvar ett namn appen själv gav det
  (`Layer N`, `Mask`, `Pasted image`) får bildens namn framför. Förut fick alla lager bildens namn
  framför, och bilder som släppts in som lager dubblades (`anna-neutral-anna-smile.png`,
  rättat 2026-11-17). Ett nytt eget lagernamn i appen ska läggas till i `OWN_NAMES`.
- Formatlistan och kvaliteten vid Save går att ändra utan öppen bild (`renderControls`), eftersom
  Many files sparar i dem. De var avstängda med allt annat på den tomma sidan fram till 2026-11-17.
- Mätt i Chrome 2026-11-17 på 1024 × 1024: bakgrundsborttagning 0,1 s, oskärpa 0,6 s, alla filter
  0,7 s per omritning.
- **Compare (H) är bara en blick**: flaggan `peek` gör att `drawLayers` hoppar över det aktiva
  lagret. Den är inget ångra-steg och inget dolt lager. Allt som arbetar på bilden släcker den
  först (`settlePending`, `beginShown`, `buildImage`): i första versionen läste Flatten den
  sammanslagna bilden medan blicken var på och tappade det aktiva lagret (två granskare hittade
  det; inget test täckte det).
- **Masken är det aktiva lagrets alfa.** Det finns ingen särskild masktyp; "New mask layer" är ett
  vanligt lager med namnet Mask och 60 % opacitet.
- **Many files** fungerar utan öppen bild och delar format och kvalitet med Save. Mappen väljs
  först; varje fil skrivs så fort den är klar (`sink`), och `writeIntoFolder` frågar filsystemet
  om namnet är upptaget precis före skrivningen och lägger annars till ett löpnummer. Samma väg
  används av "Save each layer". Ett fel från mappdialogen blir ett felmeddelande, inte tysta
  nedladdningar.
- **Markeringen** är `state.sel` (`{ points, feather }` eller null). Den ritas till en maskcanvas
  (`selMask()`, mjuk kant med canvasens blur-filter) som begränsar pensel, suddgummi och ljus och
  färg. Den är inget ångra-steg; ett steg som flyttat den bär `selBefore`/`selAfter`, och en bild
  som byter storlek tappar den.
- **Flytta, vrida, skala det markerade** är ett andra "visas men är inte tillämpat"-läge (`xform`),
  bredvid `adjust`. `settlePending(true)` tillämpar båda på vägen in i en annan åtgärd. En
  transform som inte ändrar något räknas som ingen (`xformActive()`).
- **Hålet efter det lyfta skärs bara där markeringen är hel** när kanten är mjuk (`selHole()`).
  Annars blir det en halvgenomskinlig söm när biten sätts ner nästan där den var (alfa 1-m+m²;
  mätt 2026-11-17: lägsta alfa 247 efter rättningen).
- Låtsas-webbläsaren ser inte penseldrag, vridning, skalning eller blur. Att penseln stannar i
  markeringen, och den mjuka kanten, är därför bara mätta i Chrome.
- **Släckt skärm:** Chrome ritar då en bildruta i sekunden och skärmbilder ger tidsgräns. Mät i
  sidan, vänta inte på bildrutor, och säg att inget har setts.
- Reset all går att ta tillbaka med Redo tills något annat görs (`droppedAdjust`).
  En åtgärd som inte har något att göra får inte tillämpa det visade på vägen: kontrollera först,
  anropa sedan `settleAdjust(true)`.
- Ett lagers canvas och dess ögonblicksbild kan skilja ±1 i färg på halvgenomskinliga pixlar
  (mätt i Chrome 2026-11-16; kopiering mellan canvasar avrundar). Jämför mot ögonblicksbilden, inte
  mot en tidigare avläsning av lagret.
- Förhandsvisningen räknar om hela lagret per bildruta: 23 ms för tabellerna och 101 ms med nyans
  eller mättnad på 1024 × 1024 (mätt i Chrome 2026-11-16).
- **Mellanslag är panorering bara när pekaren är över bilden eller ingen kontroll har fokus.** Annars
  hör det till kontrollen (kryssrutor går bara att nå med mellanslag). Ett klick på ritytan tar
  fokus från kontrollerna, så Enter, Escape och mellanslag sedan gäller bilden.
- **Lagerlistan byggs om vid varje ändring**; fokus lämnas tillbaka till samma lagers nya element.
- **Ångra behåller det aktiva lagret** om det finns i steget man går till.
- **JPEG har ingen genomskinlighet** och läggs på vitt. WebP med kvalitet 100 är förlustfri
  (kontrollerad värde för värde mot PNG).

- **Merge down kräver att båda lagren syns** (`mergeable()`, både i `renderControls` och i
  hanteraren). **Delete och Backspace rör bilden bara när ingen kontroll har fokus**
  (`onControl`): ett reglage behåller fokus efter ett drag. **Ett ångra-steg till en annan bild**
  sätter `matteAuto`, så nyckelfärgen gissas ur den bildens kant. **`writeIntoFolder` kastar**
  när alla namn till -9999 är tagna i stället för att skriva över det sista. Windows-namnen
  (`Values.reserved`) prövas på delen före första punkten; `batch.js` använder samma funktion.
  (Allt från granskningen 2026-11-22.)
- **Låtsas-canvasen släpper bara igenom namn som en riktig 2D-kontext har**
  (`CONTEXT_2D` i `tests/fake-dom.js`): ett felstavat anrop i `app.js` blir ett fel i testet. Ett
  nytt riktigt namn som saknas läggs till där. `blobs.type` låter ett test låtsas att webbläsaren
  inte kan skriva ett format.

- **Varning vid stängning:** `unsaved()` jämför historikens nuvarande steg med det som senast
  öppnades, sparades eller kopierades ut (`state.savedEntry`). Kopiera räknas som sparat, och att
  ångra tillbaka dit räknas som oförändrat.

Tester: `npm test` (node:test, inga paket). UI och kod på engelska.

- `tests/app.test.js` kör hela `src/app.js` mot en låtsas-webbläsare, `tests/fake-dom.js`: element
  byggda ur id:na i `index.html`, och canvas som håller riktiga pixlar för det enkla (pixeldata
  in och ut, kopiering mellan canvasar, en "avkodad bild" med ett eget mönster per pixel) men inte
  ritar former, skalar, vrider eller blandar. Den provar tillstånd (lager, historik, avstängda
  knappar, statusrad, fokus, tangenter) och om ett lagers pixlar är de öppnade, ändrade eller
  återställda. Filerna i arbetskatalogen kan ha CRLF (autocrlf): ett skript som ersätter text över
  flera rader måste normalisera radsluten först. Ett nytt id
  i `index.html` finns där av sig självt; ett nytt webbläsar-API som `app.js` anropar måste läggas
  till i `fake-dom.js`. Varje ny knapp eller åtgärd ska få ett test där.

Prov i webbläsaren kräver http: `node tests/dev-server.js` serverar mappen på 127.0.0.1:8766 och
tar emot `POST /tmp/<namn>`, så att en sparad bild kan läggas i `tmp/` (gitignorerad) och granskas
med ffprobe eller pixel för pixel. Lägg provbilden i `tmp/` så serveras den därifrån.

- **I en dold webbläsarpanel står `requestAnimationFrame` still**, så vyn ritas aldrig om och ett
  prov som väntar på en bildruta hänger sig. Allt utom själva ritningen av vyn går att prova ändå;
  för vyn: ladda sidan med `requestAnimationFrame` ersatt av `setTimeout` innan appens skript körs.
- Urklipp (Copy, Paste-knappen), spardialogen och öppning med dubbelklick går inte att prova genom
  automation: sidan måste ha fokus.

**Efter varje etapp körs `uicheck` och `codecheck`** (John, 2026-11-16), innan etappen räknas som
klar. Skillarna är skrivna för Orreriet; här gäller: UI-agenten får appens adress och
`ImageEditor.openUrl` i sin brief, granskarna får hela etappens diff, rapporterna hamnar i
`docs/ux-review-<datum>.md` och `docs/review/<datum>-code.md` / `-security.md` med kopia i arkivet.
Provservern nekar anrop från andra värdnamn och skrivningar från andra ursprung.

**Vid en egen genomgång:** börja på den tomma sidan (den John ser först; där är nästan allt
avstängt), och ett påstående om alla (alla par av grupper, alla lägen) kräver att alla finns med
i mätningen. Båda missades 2026-11-17.

Planen för kommande etapper: `docs/plan.md` (kopia i `C:\docs-archive\CKG\image-editor\`).
