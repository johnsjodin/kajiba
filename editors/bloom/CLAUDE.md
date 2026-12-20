# Bloom

Johns bildredigerare i Kajiba, för att piffa upp genererade bilder (porträtt från Forge) utan att
öppna Krita: lager, pensel, beskärning, större duk, och bilden in och ut via urklipp. Hette Image
Editor (`apps/image-editor`) till 2026-11-22; därav `window.ImageEditor` och `image-editor-groups`.
Serveras som `kajiba://app/editors/bloom/index.html`. Vanilla JS, ingen build, inga beroenden,
klassiska skript (inga ES-moduler), eftersom node-testerna läser samma filer.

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
- `src/filters.js`: rena filter (pixlar, platta färger, oskärpa, skärpa, brus med frö, scanlines)
  och vad de kostar i minne (`Filters.bytes`).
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
- `src/app.js`: gränssnitt, ritning, verktyg, in och ut. `window.ImageEditor` finns för prov (`openUrl(url)`
  öppnar en bild utan fildialog, också en data-URL; `addUrl(url)` lägger den som nytt lager;
  `buildImage(format, kvalitet)` ger filen utan spardialog; `working()` säger om en filterkörning
  pågår).
- **Generate-läget** (Kajibas `docs/bloom-generate.md`, mockup D): `shared/engine.js` (vad sidhuvudet säger om ComfyUI, och tiden bredvid förloppet; också Cuts),
  `src/gen-form.js` (rena regler: formuläret som jobb, storlekarna, framstegsraden) och `src/generate.js` (gränssnittet).
  Sidan ber huvudprocessen om en workflow med namn och värden (`kajiba.comfy`), aldrig en graf. Läget står i
  `body[data-mode]`; i Generate gör Edits tangenter, släpp och inklistringar ingenting (`generating()` i `app.js`), och
  ett menykommando byter till Edit först. Kontroller som workflowen saknar döljs (`data-key`); filraderna och LoRA-raderna
  byggs av sidan. Reglagen i Generate har klassen `fill` (eget spår och tumme i accentfärg, `--fill`; John, 2026-12-09).
  `tests/generate.e2e.test.js` kör läget mot låtsas-ComfyUI:n.
  `src/prompt.js` (`BloomPrompt`) är promptreglerna: styles, LoRA-taggar och triggerord, wildcards och varianter med körningens
  seed, embeddings och Take from prompt (som Johns LoRA Picker). Huvudprocessen kräver samma fil (`main/runner.js`), så reglerna
  finns på ett ställe. `src/gen-menus.js` är de två popup-fönstren (LoRA-listan och Styles), ett i taget, Escape och klick utanför
  stänger. `src/png-info.js` (`BloomPngInfo`) läser Forges infotext som Forge (`parse_generation_parameters`) och säger vad varje del
  blir i Bloom; en bild Bloom gjort bär sitt jobb (texten `kajiba`) och ger tillbaka mall, styles och LoRA-rader exakt. Forges namn på
  samplers finns bara där (`main/output.js` tar dem). Load workflow, PNG Info, galleriet och Edit styles är `<dialog>` i `index.html`; medan en är öppen gör
  Generates tangenter och släpp ingenting. **PNG Info sitter sist i Edits verktygsrad** (John, 2026-12-11: "dra in en bild till Edit
  och klicka på knappen och se infot"): den läser den öppna bildens fil (`state.source`), utan bild frågar den efter en, och
  `renderControls` gör den grå för en bild utan PNG-fil. Create skickar sin sparade fil med till Edit (`openUrl(url, namn, källa)`).
  Rutan sväljer tangenter och inklistringar, så att Edits Ctrl+Z inte ångrar bakom den; Use settings visar Create.
  **Hires fix och Detailer delar en grupp** (`#gen-second` under Sampling), en flik var med sitt eget kryss i fliken (John,
  2026-12-11: "Delad grupp"; de fick inte plats under varandra; "Ja, i flikarna": ett On sist i raden lästes som passets On).
  Krysset heter som fliken (`aria-labelledby`, som `tests/help.test.js` läser), och att kryssa visar fliken.
  Flikraden är lika låg som en kryssrad (18 px), och Detailerns More
  visar sina rutor i stället för de första (`#gen-ad-basic`, `#gen-ad-extra`), så att gruppen aldrig blir högre än Hires fix var
  ensam. `BloomGenerate.showTab`; ett fel visar sin flik. `tests/panels.e2e.test.js` mäter båda flikarna och More.
  **Detailern är aldrig på utan ett pass på** (John, 2026-12-20; `D.settled`, `D.switchedOn` i `detail-form.js`): ett nytt ställe
  som ändrar passen eller krysset går genom dem, så att Generate inte kan nekas för det.
  **Hires fix** (etapp 3): `Form.request` lägger till andra passet (`hires` och `hr_*`-värden)
  när rutan är ikryssad och `Form.hiresFits` (där Refine kan göras och workflowen har en storlek); huvudprocessen gör grafen
  (`Derive.hires`). Refine ber utan (`{ hires: false }`) och läser inga Hires-rutor. Förvalen är Forges och familjens
  (`HIRES_FAMILY`); infotexten har Forges Hires-nycklar, och PNG Info läser tillbaka dem.
  **From pictures** (John, 2026-12-13: "en enda modal"; Kajibas `docs/bloom-pictures.md`): Create är text till bild, och allt som görs ur
  bilder görs i rutan `#gen-from`, som knappen i Create och knappen bredvid Refines Model öppnar, vilken modell Create än har. Två flikar,
  References och ControlNet, var och en med egen modell, prompt och inställningar (sparade i `bloom-pictures` och `bloom-control`; bilderna
  hålls i sidan, högst 2 MP). `src/pictures-form.js` (`BloomPicturesForm`, rena regler: vilka workflows fliken listar, modellen, storlekarna,
  formuläret `formOf`) och `src/pictures.js` (rutan; `window.BloomPictures`). Den ändrar aldrig Create: en tom prompt tar Creates med dess
  styles, resten är det Create senast hade för den workflowen (`BloomGenerate.keptOf`), och körningen är Creates (`run`). Utan krysset
  Use the same LoRAs laddas ingen LoRA, inte heller en som en tagg eller en style nämner (`noLoras`, `Prompt.compose`). En workflow som inget kan
  utan en bild (`needsPicture`, MOSS edit) står bara i rutan (`createWorkflows`). Rutan är lika stor i varje läge.
  Edits tangenter, släpp och inklistringar på fönstret frågar `behindBox()` (`app.js`): en öppen `<dialog>` ligger över bilden, och utan
  frågan tömde Delete lagret bakom. Kortens bilder görs om vid varje ändring, så `renderCards` ger fokus tillbaka till samma kort.
  `tests/pictures.e2e.test.js`, med en klein-attrapp (Kreas graf, familjen klein) i användarens workflows.
  **References** (etapp 5a): bilder en redigerande modell tar med prompten, "image 1" och framåt, högst fyra (`src/ref-form.js`).
  Huvudprocessen säger hur många en workflow tar (`references` i workflowens beskrivning, `Workflow.describe`, ur `Derive.takesReferences`: 4) och
  lägger in dem som Comfys mall för familjen gör (`Derive.references`, före Hires fix): klein med ReferenceLatent, Qwen-Image 2.1 och
  MOSS edit (etapp 5e) i sina textnoder (`TextEncodeQwenImage21`, `TextEncodeMOSSImageEdit`), som avgör sättet (`referenceWay`).
  `MOSS Image: edit` (`main/workflows/moss-edit.json`, med edit-LoRA:n) ändrar en bild den får, så runnern nekar den utan referens
  (`Derive.needsReferences`). Detailerns delar görs utan. Edits Refine, Inpaint och Spots tar flikens bilder (5b, `sentWith`).
  **ControlNet** (etapp 5c och `bloom-pictures.md` etapp 2, Forges ControlNet-enheter): rutans andra flik, upp till tre bilder, för de
  workflows som tar dem (`control` i beskrivningen, `Derive.takesControl`: sdxl, illustrious, pony). Varje bild har egna inställningar och ett
  kryss, och **behåller sin plats**: `pictures.control` är alltid tre lång med `null` där ingen är (referenserna står tätt; `P.placeFor`,
  `P.without`). Korten är tre kopior av mallen `#gen-cn-unit`, med numret efter varje id (`gen-cn-weight-2`), och inställningarna finns kvar i
  sidan när bilden görs om. `src/control-form.js` (rena regler, också `fromInfo` som läser en enhet ur en infotext). Förbehandlarna är
  kärnans: None, Canny och Depth (etapp 5e: Depth Anything 3 som Comfys mall kör den, `Derive.DEPTH_MODEL` i `geometry_estimation`;
  listan har Depth bara när ComfyUI har noderna och filen). Ett jobbs `control` är en **lista**; huvudprocessen lägger `Derive.control` före
  Hires fix som en kedja (`kajiba_cn_1_apply` och framåt, en modell laddas en gång), och en egen Hires-prompt får en kopia av hela kedjan.
  Bara Create (runnern nekar annat), inte Detailerns delar. Infotexten har Forges `ControlNet 0` till `2` efter bildens plats (är den första av finns ingen 0, som i Forge), och PNG
  Info ställer in fliken efter dem, och dess modell, seed och prompt (`BloomPictures.takeControl`, `P.fromInfo`), så att rutans Generate gör
  om bilden; bilderna finns inte i filen, och rutan säger vilka som saknas. Hur många: `Derive.MAX_CONTROLS`.
  **Outpainting** (etapp 5d): Canvas-menyns val "Nothing, selected for Inpaint" gör duken större, markerar den nya delen
  (`Geom.outpaintRings`: 32 px in i bilden på sidorna som växte, mjuk kant 16) och ställer Refine på Fill, Whole image och Strength 1
  (`BloomRefine.outpaint`). `R.startFrom` gör det maskade ogenomskinligt, och en genomskinlig pixel ger ingen färg till Fill.
  **Background > With a model** (etapp 4a, Forges bakgrundsborttagning): `src/bg-model.js` skickar det aktiva lagret som det är vid
  senaste steget (`ImageEditor.cutout.layer`) genom ComfyUI:s modell i `background_removal` (`kind: 'background'`, grafen
  `Derive.background`, händelsesorten `mask`, som bara den hör). Masken visas som en visad ändring av sorten `cutout` (`SHOWN`,
  `Matte.cutByGrey`, som tar maskens ändar som hela), med Background-gruppens Apply, Reset och Compare; har bilden eller det aktiva
  lagret ändrats under tiden visas inget. Gruppen har två flikar, Colour och Model (John, 2026-12-11: "Två flikar"; With a model
  gjorde den 35 px för hög ihop med Refine), med Apply, Reset och Compare under båda; fliken som visades sparas
  (`bloom-background-tab`), och vad gruppen gäller står sist i rubriken (`#mat-scope`, `.group-what`, hela meningen i hovertexten).
  Flikarna är samma klasser som Hires fix och Detailer (`.tabs`, `.tab`, `.tab-body`, `.tabs-row`).
  **Detailer** (etapp 4c, Forges ADetailer): `src/detail-form.js` (rena regler: passen, orden som
  SAM 3 tar dem, vilka delar, Grow, posten till infotexten) och `src/detailer.js` (gruppen och arbetet). Med Detailer ikryssad ber
  Create om `hold`: bilden sparas inte utan hålls i huvudprocessen, och sidan lämnar sedan den färdiga (`comfy.keep`), som sparas med
  ADetailers nycklar. För varje pass hittar SAM 3 delarna (`kind: 'detect'`), och varje del görs om som Inpaints maskerade del
  (`kind: 'detailer'`, sparas inte) och läggs tillbaka skuren av den mjuka masken. Cancel sparar bilden efter senaste hela pass, eller
  som den kom; en hållen bild släpps bara osparad när sidan går (`cancelAll`). En lång Create kliver åt sidan när 256 MiB väntar
  (`MOST_HELD` i `main/runner.js`, `resting`) och går vidare när de är sparade (en vars sparning misslyckats, som vid full disk, väntas inte in); inte efter varje bild, eftersom ComfyUI laddar om modellen vid varje byte. `tests/generate.e2e.test.js`.
  **Spots** (etapp 4e, Kajibas `docs/bloom-spots.md`; John, 2026-12-11): verktyget `spot` (K) i Select-gruppen. `src/spot-form.js`
  (rena regler: klicken, brickan, vad ett klick gör, knappens namn, vad som stoppar en körning) och `src/spots.js` (klicken, raden
  vid pekaren `#spot-box`, brickorna ritade med `ImageEditor.spots.draw`). Ett klick ber SAM 3 om en mask med punkter (`kind: 'spot'`,
  `Derive.spot`, `spot_plus`/`spot_minus` som bara tar heltal); Refines knapp blir `Inpaint N spots`, och varje spot görs om med
  Detailerns `redo` (`kind: 'spotpart'`, sparas inte) och Refine-gruppens Strength, Padding, Start from och Soft inpainting.
  En mask hålls packad till sin ruta (`D.pack`, en byte per pixel), och bilden kodas en gång så länge den är densamma (`pngOf`).
  Detailer och Spots delar `BloomDetailer.jobs(kinds)`: en lyssnare per sort, så att ingen samlar på sig den andras händelser.
  En markering, en annan bild eller en ny storlek tar bort sakerna, och en ny spot tar bort markeringen; de är inga ångrasteg (som
  markeringen). Resultatet är lagret Spots; sakerna står kvar för nästa försök (bara brickorna ritas då) och försvinner med Keep eller
  när bilden ändras. `tests/refine.e2e.test.js`.
  **Image > Upscale** (etapp 3c, Forges Extras): `src/upscale.js` skickar varje lager med något på genom ComfyUI:s
  uppskalningsmodell (`kind: 'upscale'`, grafen `Derive.upscale`) till Image-menyns storlek, ett lager i taget, och
  `ImageEditor.upscale.apply` gör bilden om som ett ångra-steg; varken lagren eller rutorna sparas i output (jobbets `layer`,
`main/runner.js`), och händelserna för Upscales lager har sorten `layer`, som ingen workflowfil kan ha. Med Refine in tiles (3d,
  Forges SD upscale) görs bilden sedan om ruta för ruta genom `window.BloomRefine.request` (Refine-gruppens inställningar),
  lagd med `R.tiles`, och blir lagret Refined i samma steg. Refine och Upscale kör aldrig samtidigt (`BloomUpscale.busy`).
  **Enhance och Tag autocomplete** (etapp 7, Forges Prompt Smith och Tag Autocomplete): `src/smith.js` (`BloomSmith`, rena regler,
  porterade med Prompt Smiths tester) och `src/tags.js` (`BloomTags`, ren sökning och insättning); `src/enhance.js` (knappen bredvid
  Style och Settings-raderna) och `src/tag-complete.js` (listan `#gen-tags` för varje `textarea[data-tags]`). Anropet och nyckeln bor i
  `main/smith.js`. Text skrivs in med `execCommand('insertText')`, så att Ctrl+Z i rutan tar tillbaka den; bara när rutan har fokus, annars
  hamnar den i en annan ruta (en infälld prompt kan inte ha det, då sätts värdet). `tests/enhance.e2e.test.js`
  kör båda mot en låtsasmodell. Pilen `#gen-original` tar tillbaka det man själv skrev (John, 2026-12-14; `S.keepBefore`, `S.originalOf`):
  den räknas ur texten i rutan och det som sparats i `bloom-enhanced`, så den finns kvar efter omstart.
  **Galleriet** (etapp 8a, Forges Checkpoints- och Lora-flikar som en ruta; John, 2026-12-11): `src/gallery-form.js`
  (`BloomGalleryForm`, rena regler: vad som visas, ordningen, familjerna, vilken workflow en checkpoint väljs i) och `src/gallery.js`
  (rutan `#gen-pics`, knappen `#gen-gallery` och LoRA-listans Pictures). Ett kort gör det det gör i Forge genom `BloomGenerate`
  (`takeLora`, `dropLora`, `chooseModel`, `chooseWorkflow`); Find on Civitai är `comfy.lookup`, en fil i taget. Korten flyttar sig inte
  efter ett klick (`own` läses bara när det som visas ändras). `tests/gallery.e2e.test.js`.
  **Source: On Civitai** (etapp 8b; John, 2026-12-11): samma sökruta, familj och sortering frågar Civitai (`kajiba.civitai.search`,
  efter en paus i skrivandet, `SEARCH_MS`, eller Enter); en ny sökning höjer `civ.gen` så att ett äldre svar släpps, och nästa sida
  kommer när sista kortet syns. Ett kort är en `.gen-pic-cell` med kortets knapp och nedladdningsknappen bredvid (en knapp i en
  knapp går inte); tangentbordet har detaljens Download. Galleriet öppnat för en rad är alltid On this computer. **Workflows On Civitai** (etapp 8c):
  kortets knapp är Load (`G.loadButton`), som läser filen i huvudprocessen (`kajiba.civitai.workflow`) och öppnar Load workflows ruta
  över galleriet (`BloomGenerate.showDraft(draft, then)`); en zip med flera har listan `#gen-load-pick`, och en som inte går att läsa
  säger varför och lämnar den visade. Save stänger galleriet. Reglerna (versionen ett kort visar, om filen finns, vad stegen säger) är `G.versionFor`, `G.onDisk`,
  `G.downloadSaid`, `G.getButton`. **Detaljen är en kolumn som aldrig rullar** (UX-granskningen 2026-12-11-8, H1: 40 triggerord
  tryckte ut Download): namnet högst två rader, filen, "By" och "Goes to" en rad var med hela texten i hovertexten (`texts`), orden i
  `#gen-pics-words` som rullar, bilden alltid 220 px; statusraden är en rad. En misslyckad nästa sida frågas igen först efter
  `MORE_WAIT_MS` (sista kortet står kvar i sikte), och ett byte av Source släpper en sökning som väntar eller är på väg (`civ.gen`).
  `gallery.e2e.test.js` mäter kolumnen med långa namn och 40 ord.
  **Valda triggerord** (John, 2026-12-11: en karaktärs-LoRA har ett ord per outfit): orden i galleriets detalj väljs med klick, och
  knappen under lägger till LoRA:n som rad med dem (`G.wordsButton`). Valet bor på raden (`li.dataset.words`, `words` i raden och
  jobbet), visas som "2 words" vid namnet, och körningen lägger bara till de valda som LoRA:ns info fortfarande har
  (`Prompt.chosenWords`); utan val alla, som förut. Prompten ändras inte. Ett nytt LoRA-val på raden tar bort valet.
  **Varje väg in för orden går genom `Prompt.rowWords`** (högst 200 ord om 200 tecken, kapat före allt annat): raden, formuläret,
  PNG Info och huvudprocessen (`Runner.rowOf`); en bilds text kan bära hur många som helst (säkerhetsgranskningen 2026-12-11: 50 000
  ord frös sidan vid varje start). Detaljen följer kortet pekaren vilar på (`REST_MS`), inte ett den passerar på väg till orden;
  `page.hover` hoppar utan väg, så provet går vägen med `mouse.move(..., { steps })`.
  **En LoRA-rad finns bara för en vald LoRA** (John, 2026-12-14): Add LoRA lägger raden när listan öppnas, och `dropEmpty` tar bort
  den när listan stängs utan val.
  **Prompten är en sektion över bildens fot** (John, 2026-12-14: "in- och utfällbara sektioner"; mockup B i Kajibas
  `docs/mockups/bloom-create.html`): `src/prompt-line.js` (`BloomPromptLine`), reglerna i `Form.promptHeight` och `Form.promptLine`.
  Raden under bilden (`#gen-line`) är alltid där, med Generate sist på samma ställe; infälld visar den prompten. En körning som
  startar fäller in sektionen (`started`), utom med Keep open, då bilden står ovanför den i stället för under. P och Escape. Kod som
  ändrar prompten eller stilarna utan `input` anropar `Line.render()` (`renderGo` gör det också). En infälld prompt går inte att ge
  fokus. Stilarna får tre rader, sedan +N; Styles-menyn öppnas uppåt (`Menus.over`). Högerpanelen rullar aldrig: LoRA-listan tar
  resten och rullar i sig själv. `tests/prompt-line.e2e.test.js`; i de andra e2e-testerna är Keep open på.
  **Workflowens egna reglage** (etapp 9; John, 2026-12-12: "C: egen kolumn"): `src/own-form.js` (`BloomOwnForm`, rena regler: höjden,
  värdena, vad som är fel) och `src/own.js` (kolumnen `#gen-own` bredvid inställningarna, bara när workflowen har några). Load workflows
  More controls kryssar dem; kolumnen får aldrig rulla, så ett kryss som inte får plats tas inte (`MOST`, `PICTURES`, `ROW`, `TEXT` är
  höjderna i `styles.css`: ändras en, ändra den andra; `tests/own.e2e.test.js` mäter en full kolumn). Värdena sparas per workflow,
  bilderna inte. Med kolumnen framme visar raden under bilden sju resultat, alltid med det som visas (`Form.resultsShown`). `own-form.js` (och `control-form.js`) laddas före
  `png-info.js`. Samma fil laddad igen öppnas med valen den sparades med (`main/saved-workflows.js` `before`: samma noder), och
  Replace lägger den i den gamlas ställe (den gamla filen i papperskorgen); bara användarens egna går att ersätta. Ett ställe som tar ett
  bildsläpp själv har `data-drop`, så att ramen runt scenen inte tänds där och blir kvar.
  **Bildvisaren** (John, 2026-12-11: "Som i Forge", "Fit to screen"): ett klick på Creates sparade bild (`onStage`, inte en
  förhandsbild; ett klick på bilden i visaren stänger den, John 2026-12-14) öppnar `viewer.html` med `window.open`, det enda fönster en sida får öppna (`isViewer` i `main/paths.js`). Den läser
  bilderna ur sin opener (`BloomGenerate.pictures()`) vid varje steg, har pilar och Close på skärmen (John, 2026-12-11: "Ja, pilar
  och stäng"; samma handlingar som tangenterna, `act`), egna tangenter (`VIEWER_KEYS` i `src/keys.js`, regler i
  `src/viewer-form.js`), och huvudprocessen stänger den när Bloom-sidan gått (`did-navigate`, inte när den börjar gå: lämnarutan kan
  behålla den). Den har ingen brygga till huvudprocessen (hjälpfönstrens inställningar). Ett andra klick visar bilden i den öppna.
  Bilden på scenen är en knapp med namn när den är sparad, och fokusringen ligger innanför (`#view-wrap` klipper det utanför).
  **Refine and inpaint** (Edits första grupp, etapp 2): `src/refine-form.js` (rena regler: storlekarna, maskens del, Start from,
  jobbet ur Generates) och `src/refine.js` (gränssnittet). Den tar Creates workflow, modell, LoRAs och sampling
  (`window.BloomGenerate`), eller en egen modell i rutan Model (John, 2026-12-10), som körs med sin workflows inställningar som Create
  senast hade dem (`requestWith`) och aldrig ändrar Create; listan är `R.modelChoices`, och ComfyUI tillfrågas bara när gruppen öppnas.
  Edits bild, mask och lager tar den ur `ImageEditor.refine`; huvudprocessen gör grafen (`main/derive.js`).
  Masken är markeringen, annars det som är målat på det översta synliga lagret som heter Mask. **Ett resultat är ett lager direkt**,
  och nästa körning utgår från originalet igen och byter innehållet i samma lager och samma ångrasteg (`Undo.amend`), tills John
  trycker Keep eller ändrar något i bilden (John, 2026-12-13: "Originalet"). `attempt` i `refine.js` är försöket: bilden före och efter
  resultatet (knappen säger då `again`), jämförda med `BloomRefineForm.same` (lagren och deras sparade pixlar, så att ett ångrat drag räknas som orört); det som
  går in är `original()`s dokument. Ett resultat som kommer sedan bilden ändrats stannar i raden. Ett resultatlager har `over`, lagret
  det lades på, så att ett nytt aldrig hamnar under ett äldre (`overFor`). Händelserna bär jobbets `kind`, så Create och Refine
  hör var sina. `tests/refine.e2e.test.js`. Knappar i en `.kajiba-dialog` får `kajiba.css` kontrollhöjd: ett kort eller en
  ordknapp skrivs `.kajiba-dialog .klass`. Id:t och klassen `gen-styles` är stilchipsens rad; Edit styles är `gen-es`.
- **Laddordningen** (`index.html`, och `boot` i `tests/fake-dom.js` i samma ordning):
  `../../shared/keys.js`, `../../shared/session.js` och `../../shared/prints.js` (fingeravtryck,
  `KajibaPrints`) före `../../shared/project-ui.js`, `values.js` före `layers.js` och `batch.js` (de
  tar `Values` när de laddas), `filters.js` och `matte.js` före `work.js`, `project.js` efter
  `batch.js`, `keys.js`, `../../shared/recover.js` och `copies.js` före `app.js`; efter `app.js` `../../shared/engine.js`, `prompt.js`, `own-form.js`, `control-form.js`, `png-info.js`, `gen-form.js`, `gen-menus.js`, `own.js`, `prompt-line.js`, `generate.js`,
  `ref-form.js`, `detail-form.js`, `detailer.js`, `refine-form.js`, `pictures-form.js`, `pictures.js`, `spot-form.js`, `spots.js`, `refine.js`, `upscale.js`, `bg-model.js`, `smith.js`, `tags.js`, `enhance.js`,
  `tag-complete.js`, `gallery-form.js`, `gallery.js` (bara i sidan). Färgerna kommer ur `shared/theme.css`, hjälpsidans stil ur
  `shared/help.css`.

## Hur det hänger ihop

- **Ingen rullning** (John, 2026-11-17: "Jag vill inte behöva scroll alls"). Lagren ligger i en
  panel till vänster, bilden i mitten, och verktygsgrupperna till höger är fällbara (`details.fold`,
  flera kan vara öppna, läget sparas i `localStorage` under `image-editor-groups`, det gamla namnet
  så att Johns läge inte tappas). Två öppna grupper ska få plats, tre får rulla; tätaste paret var
  Background + Filters, med 96 px kvar (2026-11-22). Reglagen är en rad vardera (`label.slide`). Colour balance och Curve
  delar `name`, så den ena stänger den andra.
- **Blooms menyer** (menyraden är svitens, se Kajibas `CLAUDE.md`): File (de fem filkommandona, Save
  each layer och Settings), Edit (Undo, Redo, Copy, Paste,
  Invert, Fill), Image, Canvas, Crop, Many files och Help; Alt+F, E, I, C, R, M, H. Menypanelerna
  öppnas direkt under sin rubrik, som i Cut och Wave (John, 2026-11-23). Ett klick utanför stänger en
  meny, utom Crop-menyn vid ett klick i bilden (`data-stay-for="#view"`): den ska stå kvar medan
  rektangeln dras.
- **Blooms flik i Settings** (`#settings-bloom` i `index.html`, John 2026-12-11): Export as och Quality, och modellerna för
  Upscale (`upscale-model`), Background (`mat-model`) och Detailer (`gen-ad-model`, en för alla pass); ControlNets står i From pictures;
  etapp 7: Tag autocomplete (`tags-on`) och Enhance (`smith-endpoint`, `smith-model`, `smith-key`; presetet, `smith-preset`,
  står bredvid Enhance i Create; John, 2026-12-14).
  Modulerna fyller sina listor som förut och också när fönstret öppnas (`KajibaSettings.onOpen`); de sparar valet som förut. En
  rubrik i fönstret är `<label for>` (hjälptestet läser namnet så), och ett `>` i en `title` bryter testets läsning.
- **Hovertext och hjälp** (svitens regler, se Kajibas `CLAUDE.md`): varje grupprubrik har också en
  hovertext. `tests/help.test.js` kräver dessutom att varje `<span class="ui">` är en text på sidan;
  en kontroll utan synligt namn står i `UNNAMED`, men lägg hellre en etikett på sidan.
  `shared/help.css` måste ta tillbaka `html`, `body` och `main` från `styles.css`; använd inte id:t
  `help` eller klasserna `.group`, `.row`, `.note`, `.sub`, `.fold`, `.panel` på hjälpsidan.
- **Kortkommandona** (`BLOOM_KEYS`, svitens regel; Photoshop är förlagan): `keydown` avgör efter
  `Keys.action` bara om åtgärden gäller där tangenten trycktes (`typing()`, `onControl()`, Enter- och
  Escape-ordningen, Delete bara utan fokus på en kontroll). En kombination gäller exakt: Shift+B är
  inte B, Ctrl+Shift+S sparar inte. Musen står i hjälpen i ord (`<kbd>Alt</kbd>+wheel`), och varje
  `<kbd>` i tangentavsnittet ska finnas i tabellen.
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
- **Utseendet** (svitens, se Kajibas `CLAUDE.md`): sidan, sidhuvudet och kontrollerna är
  `shared/base.css`, platta; `styles.css` har bara Blooms eget. En ikonknapp är
  `<button class="ic-only ic-x">Namn</button>`: namnet står kvar som text (hjälptestet, skärmläsaren,
  testerna som läser verktygsgruppens knapp), och gruppknappen byter ikon med `TOOL_ICONS`. Panelerna
  har sömmar mellan grupperna, inga ramar. Klassen `.group` är upptagen (sidhuvudets `inline-flex`):
  kolla ett klassnamn mot `styles.css` innan det används.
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
  dragets alfa (`Mask.tint`). Utan det blev en mjuk pensel nästan hård.
- **Blandningslägen kräver en egen sammanslagen bild** (`composite()`); samma bild används för spara,
  kopiera och pipetten.
- **Alla knappars avstängda läge sätts på ett ställe**, `renderControls()`. Dragläget hålls i
  `drag`, inte i pekarfångsten.
- **"Visas men är inte tillämpat"**: `adjust` har en `kind`, och tabellen `SHOWN` säger för varje
  sort (look, matte, cutout) hur den räknas ut (`paint`), om den ändrar något, hur den nollställs,
  tas undan och ges tillbaka, och vad statusraden säger. **Light and colour och Filters är en sort, `look`, med två delar**
  (John, 2026-12-14: ett reglage i den ena nollade den andras medan effekten låg kvar): båda räknas ut tillsammans ur lagret som
  det var, ljuset först. Apply tar båda i ett steg, Reset sin egen del, och Escape och ångra den som ändrades sist
  (`adjust.part`). Background börjar på lagret som det är och tillämpar därför det visade först (Flatten colours före Background). Varje åtgärd som ändrar bilden går genom
  `begin()`, som först tillämpar det visade som ett eget steg (`settleAdjust(true)`). **En hanterare
  som läser ett fält måste läsa det före `begin()` / `beginShown()`**: tillämpningen ritar om fälten.
- **Filter och bakgrund räknas ut i en Worker** (John, design.md "Byggordning"), så att sidan aldrig
  fryser och förhandsvisningen ändå är exakt (hela lagret). Sorterna med `offThread` i `SHOWN` går
  genom `runOffThread`; ljus och färg utan filter är snabb och räknas i sidan. `adjust.doneFor` är inställningarna
  (som JSON) vars resultat ligger i `adjust.out`: bara när de skiljer sig från de nuvarande räknas
  något ut. **En nyare inställning kastar den pågående körningen** genom att stänga workern och
  starta en ny (en körning går inte att avbryta inifrån); svar från en gammal körning släpps
  (`job`). **Apply och Enter väntar** på körningen (sidan är upptagen, `state.busy`, och inget annat
  kan ändras under tiden); **Apply på vägen in i en annan åtgärd** (`showAdjust(false, true)`) räknar
  ut i sidan direkt, eftersom anroparna är synkrona. Workern släpps när det visade tar slut, varje
  ställe som sätter `adjust = null` anropar `stopWorker()`. Går ingen worker att starta, eller går
  den sönder, räknas allt i sidan. `tests/bloom.e2e.test.js` mäter att sidan lever under en tung
  körning (tiderna i Kajibas `docs/session-log/2026-11-23-2.md`).
- **Minnesspärren:** före en filter- eller bakgrundskörning räknas minnet ut (`Work.bytes`: det
  sorten håller samtidigt, plus fyra kopior av lagret) och en körning över `Work.LIMIT` (2 GiB) vägras
  med ett felmeddelande; reglaget går tillbaka. Oskärpa på 8192 × 8192 behöver 4 GiB, och slut på
  minne i renderaren kraschar sidan med osparat arbete. Gränsen släpper igenom oskärpa och skärpa
  till cirka 5800 × 5800, pixlar till cirka 6700 × 6700, brus, scanlines och bakgrund i alla
  storlekar; hjälpens Limits säger detsamma. En ny tung sort är en ny rad i `Work.KINDS` med sin
  `bytes`.
- **En visad ändring inom en mjuk markering blandas med lagret som det var** (`drawAdjust`): lagret
  med markeringen urskuren, plus den ändrade bilden beskuren till markeringen (`lighter`).
- **Bakgrundsborttagningen sprider sig bara genom pixlar inom toleransen**; den mjuka konturen gäller
  de två pixlarna närmast det borttagna. Mät en sådan ändring på en yta, inte en punkt. En figur som
  når bildens kant i bakgrundens färg läcker ändå, därför är standardtoleransen 3. Kanten räknas ut
  som en blandning (`rimAlpha`); tre pixlars sökning gav under 5 % till och är inte värt risken.
- **Nyckelfärgen gissas bara när användaren ber om det** (första ändringen för en bild, eller From
  the border), aldrig under ritningen, och behålls efter Apply. Gissningen kräver att färgen täcker
  en fjärdedel av kanten. Ett ångra-steg till en annan bild sätter `matteAuto`.
- Panelerna (`.panel`) är `position: relative` så att `.visually-hidden` stannar i panelen.
- En canvasbakgrund i CSS med en ogenomskinlig gradient täcker `background-color`: sätt
  `background-image: none` för färgrutan.
- **Filer** (svitens regel): Open file med `files.open` (sökvägen följer med som `state.source`, som
  ångra bär), ett släppt fils sökväg med `files.dropped`, Many files och Save each layer utan projekt
  med `files.chooseFolder` + `files.writeNew`. Urklippet går genom `navigator.clipboard`.
- **Projektet** (design.md "Projektmappen"): Save project skriver varje lager som PNG i
  `image/layers/` (`projects.writeFile`, ersätts vid varje sparning), sedan `project.json` med
  fingeravtryck (SHA-256 räknas i sidan med `crypto.subtle`: `projects.check` tar inte en sökväg i
  `layers/`), sedan `projects.prune`. Källbilden kopieras inte in (designen: den ligger orörd i
  Forges mapp); dess sökväg står i `project.json`. Open project bygger dokumentet igen som ett
  ångra-steg (`replaceDocument`, samma väg som Open); en lagerfil som saknas, ändrats, inte är en bild
  eller har fel storlek sägs i statusraden och lagret blir tomt eller som filen är nu, och då räknas
  bilden som osparad. Projektet bor i sidans adress (`KajibaProject`); öppnad från startsidan med
  `?project=` öppnas dess bild direkt, annars kommer Bloom bara ihåg projektet. Ersätta och ångra
  över Open project är svitens regler; Open projects ångra-steg bär `crossing`, och `followProject`
  sätter projektet efter ångra och gör om. Hela sparningen och öppningen
  sker med `state.busy`, så inget ändras under tiden. **Close project** (`closeProject`) lägger ett ångra-steg med samma lager och
  `crossing` till inget projekt, utan att bilden blir osparad (`savedEntry` följer med när den var sparad), och stannar i Create:
  Create sparar då i Kajibas Pictures-mapp, med ett projekt i `<projekt>\image\output` (huvudprocessens `picturesFor`).
- **Ctrl+S är Save project** (John), och den färdiga bilden är Export (Ctrl+Shift+E). **Save picture** (Ctrl+E; John, 2026-12-14)
  sparar bilden som den syns som PNG där Create sparar sina, utan dialog (`files.savePicture`, `Output.saveEdited`, `00170-edit.png`).
  Export, Copy, Save picture och Save project räknas som sparat för `unsaved()`.
- **"Save each layer"** skriver aldrig över: i ett projekt i dess `image/`, utan projekt i en mapp
  som väljs först. Filen heter som lagret (`Batch.layerBase`); bara ett lager med ett namn appen
  själv gav (`Layer N`, `Mask`, `Pasted image`, listan `OWN_NAMES`) får bildens namn framför. Save
  mask går samma väg som Export.
- **Many files** fungerar utan öppen bild och delar format och kvalitet med Export. Mappen väljs
  först, också i ett projekt; varje fil skrivs så fort den är klar (`sink`). Filerna väljs med
  `<input type=file>` (de läses först när de görs om, inte alla på en gång).
- **Markeringen är konturer** (`state.sel = { rings, feather }` eller null, fylls jämn-udda: en
  kontur i en annan är ett hål), ritad till en maskcanvas (`selMask()`). Rektangel och Lasso är en
  kontur; Wand ger flera (`Select.outline` spårar en mask längs pixlarnas kanter, `Select.rasterize`
  tillbaka, `Select.combine` för Shift och Alt). Markeringen är inget ångra-steg; ett steg som
  flyttat den bär `selBefore`/`selAfter`. **Flytta, vrida, skala det markerade** är ett andra visat
  läge (`xform`). **Hålet efter det lyfta skärs bara där markeringen är hel** (`Mask.hole`), annars
  blev det en halvgenomskinlig söm.
- **Penselns markör ritar Bloom själv** (`brushCursor`, `drawBrushCursor`; John, 2026-11-22): med
  Brush och Eraser döljs systemets markör över bilden och ringen och ett kors ritas kring samma
  skärmpunkt, eftersom Windows hårkors hamnade en punkt fel vid 150 %. Där ett drag inte ändrar
  något (`Select.paints`: utanför markeringen, ett dolt lager) är markören not-allowed och ingen
  ring ritas (`tests/cursor.e2e.test.js`).
- **Verktygsgrupper** (John, 2026-11-22): Paint (Brush, Bucket) och Select (Select, Lasso, Wand, Spots) är
  en knapp med senast valda verktyget plus en utfällning (`details.tool-more`, i `MENUS`, stängs vid
  klick utanför). Inställningsraden visar penselns eller Wand/Buckets (Tolerance, Contiguous),
  aldrig båda: raden har inte plats. W och G som i Photoshop.
- **Wand och Bucket** tar området av liknande färg på det aktiva lagret (`Select.similar`, samma
  toleransskala som Background); Bucket fyller det solitt (`Adjust.fillArea`) inom markeringen.
- **Flatten colours** (Filters, John 2026-11-22: genererade bilder har "arton nyanser av svart"):
  `Filters.flatten`, tolerans 0–50 på Backgrounds skala, efter Pixel size. Grupperna sås efter
  täthet (punkter i ett litet färgområde), inte exakt färg: annars vinner en kontur av ett enda grått
  över ett brusigt svart. "Keep the outlines smooth" (`edges`): en punkt där minst hälften av
  grannarna liknar den är yta; en fjärdedel eller färre är kontur och lämnas. Den hjälper Background
  på brusiga bakgrunder, inte mot läckage vid kanten. Mjuka övergångar får synliga band.
- **Edit > Invert och Fill** (fyller med penselns färg; John, 2026-11-22) är `Adjust.invert` och
  `Adjust.fill` (Keep the shape behåller varje pixels alfa) genom `changeLayer`, och blandas in i
  markeringen med `putWithin`, samma väg som Light and colour. De ligger i Edit-menyn för att
  högerpanelen inte har plats för en rad till.
- **Compare (H) är bara en blick** (`peek`); allt som arbetar på bilden släcker den först.
- **Masken är det aktiva lagrets alfa**; "New mask layer" är ett vanligt lager med namnet Mask.
- Reset all går att ta tillbaka med Redo tills något annat görs (`droppedAdjust`). En åtgärd som inte
  har något att göra får inte tillämpa det visade på vägen: kontrollera först, anropa sedan
  `settleAdjust(true)`.
- **Merge down kräver att båda lagren syns** (`mergeable()`). **Delete och Backspace rör bilden bara
  när ingen kontroll har fokus** (`onControl`). Windows-namnen (`Values.reserved`) prövas på delen
  före första punkten.
- **Varning vid stängning** (Kajibas ruta, `KajibaLeave`, svitens regel; i `fake-dom.js` en attrapp
  som bara lägger `beforeunload`): `unsaved()` jämför historikens nuvarande steg med det som senast
  öppnades, sparades i projektet, exporterades eller kopierades ut (`state.savedEntry`; `outEntry` när det bara exporterats, så att
  kopian vid en krasch står kvar). Kopian är `src/copies.js`: en PNG per lager, skriven bara när lagret ändrats, på en egen tråd
  (`copies-worker.js`).
- **JPEG har ingen genomskinlighet** och läggs på vitt. WebP med kvalitet 100 är förlustfri.
- Ett lagers canvas och dess ögonblicksbild kan skilja ±1 på halvgenomskinliga pixlar (kopiering
  mellan canvasar avrundar): jämför mot ögonblicksbilden. En helt genomskinlig pixel behåller ingen
  färg i en canvas.

## Prov

- `node --test` i `editors/bloom` (cirka 40 s, och 45 s till för e2e-testet).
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
  `confirms.asked`. SHA-256 svarar direkt (nodes egen går på en annan tråd, och testerna räknar
  varv, inte tid). Filer och projekt provas i `tests/project-app.test.js`.
- **Låtsas-workern kör `src/filters-worker.js` själv**, i samma tråd: svaret kommer direkt. Med
  `workers.hold` väntar meddelandena i `workers.queue` tills `workers.release()`, så att ett test kan
  ändra en inställning medan en körning pågår; `workers.crash` får den att gå sönder,
  `workers.broken` gör att ingen kan startas, och `dom.globals.Worker = undefined` (i `setup`) tar
  bort den helt. `boot(setup, replace)` byter ut ett skript (`{ Work: { ...Work, LIMIT } }`) för att
  prova spärren på en liten bild.
- **I den riktiga appen:** `tests/bloom.e2e.test.js` startar Kajiba, klickar `#open-bloom` och
  öppnar en bild gjord på en canvas med `ImageEditor.openUrl(dataUrl)`. `KAJIBA_SKIP_E2E=1` hoppar
  över e2e-testerna.
- **I ett dolt eller släckt fönster står `requestAnimationFrame` nästan still**: mät att sidan lever
  med uppgifter (en `MessageChannel` som skickar till sig själv), inte med bildrutor.
- **Mutationstest utan `--in`** (bara den här mappen kopieras): testerna når `../../shared/keys.js`,
  så sätt `TEMP` och `TMP` till en mapp `<x>/editors` där `<x>/shared/keys.js` finns, och `KAJIBA_SKIP_E2E=1`.
- Urklippet går inte att prova genom automation. Kajibas dialoger går: `answerDialogs` i
  `tests/helpers/app.js` svarar dem i huvudprocessen (`tests/bloom-files.e2e.test.js`).
- Vid `uicheck` (svitens regel, se Kajibas `CLAUDE.md`) får UI-agenten `ImageEditor.openUrl` i sin brief.
- **Vid en egen genomgång:** börja på den tomma sidan (där är nästan allt avstängt), och ett
  påstående om alla (alla par av grupper, alla lägen) kräver att alla finns med i mätningen.

**Characters-läget** (figurer för sprite sheets) ligger på grenen `characters` sedan 2026-12-13 (John: "lägg den på sin egen branch tills vi har
nåt ställe för den"). Det var i develop en dag, så en merge av grenen ger det inte tillbaka: gör en `git revert` av committen som tog bort det.
Biblioteket med kroppar och delar ligger i Kajibas `docs/characters/library/`.

Den gamla planen för Image Editor ligger i `C:\docs-archive\CKG\image-editor\`.
