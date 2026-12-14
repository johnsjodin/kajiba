# Kajiba

Johns editor-svit: **Cut** (video), **Bloom** (bild) och **Wave** (ljud) i en Electron-app med en
startsida. Samma familj som Johns Forge-extensions (också Kajiba), men de syns inte i appen.
Designen, med alla Johns beslut: `docs/design.md` (kopia i `C:\docs-archive\CKG\kajiba\`). Läs den
före en ändring som rör flera editorer, projekt, filer eller kortkommandon.

## Var saker bor

- `main/`: huvudprocessen. `main.js` (fönstret, `kajiba://`, vakterna), `paths.js` (vilken fil en
  adress serverar; ren, testad), `presets.js` (Waves egna förinställningar i inställningsmappen; en sida når dem bara med sort och namn. Den nya har ett synligt namn innan den
  gamla hamnar i papperskorgen, och inget ersätts som sidan inte visste om).
  Ett namn från en sida kontrolleras med `Files.isSafeName`, aldrig genom att jämföra med `safeName` (`safeName(null)` är `null`).
  `ffmpeg.js`: FFmpeg och ffprobe (probe, toWav, toMp4, Theora, toOgg). Det en sida skickar som bytes går in genom stdin
  med ett tvingat format (`-f wav -protocol_whitelist pipe`), och `isWav` nekar annat först, så att inga filer eller listor läses.
  Blooms motor (`docs/bloom-generate.md`): `comfy.js` (ComfyUI:s kommando och svar), `engine.js` (startar ComfyUI när Bloom
  öppnas, släpper modellerna när man lämnar Bloom, stänger processträdet när Kajiba stängs), `workflow.js` (Bloom-workflows i
  `main/workflows/`, grafen ett jobb skickar), `negative.js` (en workflow som nollar sin negativ får en tom text i stället, så att varje modell har rutan; John, 2026-12-14), `runner.js` (kön, websocketen, Cancel; ett jobbs händelser går bara till sidan
  som bad om det; `saved(fil)` säger om Kajiba sparat bilden, och bara en sådan visas i Utforskaren, `comfy:reveal`), `output.js` och `png.js` (bilden i `<mapp>/<datum>/` med Forges namn och infotext; mappen är `picturesFor` i `ipc.js`: med ett projekt i sidans adress `<projekt>/image/output`, utan Pictures-mappen, `docs/first-run.md`).
  **Video i Cut** (`docs/cut-generate.md`): `wan.js` (ren: Wan 2.2:s graf, vilka filer ComfyUI måste ha, gränserna för storlek och längd) är
  runnerns jobbsort `video`: rutorna hämtas, FFmpeg gör dem till en MP4 med infotexten i (`fromFrames`), och sidan får läsa filen. Wan
  ryms bara om ComfyUI inte sparar något mellan noderna, så den startas om med `--cache-none` (`LEAN`) när Cuts Create ber om den, och
  på vanligt sätt när Bloom gör det (`engine.start(lean)`). Cut startar den först när Create visas.
  `comfy.js` kör fyra uppställningar (`layouts`: venv bredvid, `python_embeded`, `.venv` inuti, ComfyUI Desktop byggt ur dess källkod
  och inte provat mot en installerad), och `comfy-find.js` letar upp en ComfyUI för startsidans rad (`launcher/comfy-row.js`) tills
  `comfyRoot` är vald; en testapp letar bara i `KAJIBA_COMFY_LOOK` (`launch({ comfyLook })`), aldrig på datorn. `engine.use` byter
  mapp när ComfyUI inte startat än. `home.js`: Kajibas hem, där `projects` och `output` ligger om inget annat valts (installationsmappen,
  i en testapp `KAJIBA_HOME`, `Dokument\Kajiba` när den inte går att skriva i); `tools/package.js` lämnar dem. Testerna kör
  `tests/helpers/fake-comfy.js`; en testapp startar ingen ComfyUI (`KAJIBA_COMFY=off`). `library.js`: Blooms egna styles och
  wildcards i inställningsmappens `bloom/`, kopierade en gång ur Forge (`forgeRoot`, förval `C:\AI\ForgeNeo`) när Bloom först startar
  ComfyUI; en LoRA:s info (triggerord, föredragen vikt, familj) läses ur Forges `.json` bredvid LoRA:n, i de mappar ComfyUI säger
  (`/internal/folder_paths`), om en checkpoint är SAM 3 ur filens huvud (`isFinder`, samma tensor som ComfyUI känner igen den på; namnet bara när filen inte går att läsa), och en modells familj som LoRA:ns (`modelFamilies`; Model listar workflowens familj, `Form.modelGroups`), annars ur filens eget huvud: tensorernas namn och mått (`tensor-family.js`, ComfyUI:s egna kännetecken; ComfyUI sorterar en modell först när den laddas och lämnar inte ut svaret, en LoRA aldrig), och för en GGUF först `general.architecture` (`gguf.js`; "flux" är både Flux.1 och Flux.2). Svaret skrivs en gång i `.json`-filen bredvid (`family-note.js`, nyckeln `kajiba`, och en LoRA:s tomma `sd version` för Forge; John, 2026-12-13), aldrig i Civitais post: räkna upp `RULES` när kännetecknen ändras, så läses alla filer om. Ett huvud skiljer inte SDXL, Illustrious och Pony åt: en sådan är `xl` och står som okänd hos alla tre. `families.js`: vilka LoRAs som hör till en workflow, Johns LoRA Info-familjer, och Wan (video), som Bloom inte har någon workflow för: en modell av en familj vi inte kan köra ska ha en egen familj, annars står den som okänd i allas listor.
  **Find on Civitai** (etapp 8a, LoRA Info:s uppslag porterat): `civitai.js` (rent: fälten och posten `civitai_lookup` som LoRA Info
  skriver dem, bara tomma fält fylls), `civitai-client.js` (API:t; `KAJIBA_CIVITAI` är adressen, en testapp har `off` om inte
  `launch({ civitai })` ger `tests/helpers/fake-civitai.js`; med en annan adress än Civitais hämtas bilder bara därifrån, så att ett
  inspelat svar aldrig når Civitai), `lookup.js` (en fil i taget: hash, json skriven atomiskt, förhandsbild) och `http.js` (ett svar
  läst med tak). Inget test når den riktiga Civitai. **Galleriet On Civitai** (etapp 8b): `civitai-search.js` (rent: sökningens
  adress, alla modeller med `nsfw=true` och kortets bild SFW först med `pickPreview`, familjen som Civitais egna basmodellnamn ur
  `/enums`, målmappen: Forges när ComfyUI har den), `civitai-download.js` (kön, en i taget, till `<namn>.part` som får sitt namn när
  SHA256 stämmer, också efter Motrix, som Kajiba läser om; en fil utan SHA256 hos Civitai hämtas inte; Stop gäller från början,
  också medan versionen och mapparna frågas; sedan json och bild med `lookup.known`; bara `.safetensors`) och `motrix.js` (Johns Motrix över aria2:s JSON-RPC
  på 127.0.0.1, nyckeln ur Motrix egen `system.json`; `KAJIBA_MOTRIX=off` i en testapp om inte `launch({ motrix })` ger
  `tests/helpers/fake-motrix.js`). En nedladdning tar nyckeln i Settings > Bloom (`civitai-key.js`, krypterad som Enhance-nyckeln),
  annars LoRA Info:s i Forges `config.json` (`forgeKey`), läst när den behövs och aldrig kopierad; den skickas bara till Civitais nedladdningsadress, aldrig vidare till lagringen eller till Motrix: Motrix får bara
  Civitais signerade adress (`link`), och skickar Civitai filen direkt laddar Kajiba ner den själv. **Workflows On Civitai** (etapp 8c): laddas aldrig ner till en mapp.
  `civitai-workflow.js` (rent: workflowerna i versionens `.json` eller `.zip`, kollade med `Convert.kindOf`, med tak för filen, varje
  workflow och allt uppackat tillsammans) och `zip.js` (en zip läst i minnet med `zlib`, inget skrivs med en posts namn); filen läses
  med `civitai.bytes` (bara med SHA256) och öppnas i Load workflows ruta, en workflow i taget (`comfy:pickWorkflow`). `smith.js`: Prompt Smith (Blooms Enhance)
  och Tag Autocompletes listor; presets, inställningar och taggfiler kopieras en gång ur Forge till `bloom/presets` och `bloom/tags`,
  språkmodellen anropas här. API-nyckeln sparas krypterad när Windows kan (`safeStorage`; annars i klartext, som Forge), går aldrig
  till en sida, och skickas bara till ursprunget den gavs för (`keyFor`) och bara över https eller till den här datorn. En testapp importerar
  inget ur Johns Forge (`KAJIBA_FORGE=off`; `launch({ forge })` ger en mapp). **Load workflow:** `convert.js` gör en
  workflowfil till API-formatet (Comfys eget format genom Comfys egen sida i ett dolt fönster med egen session), `guess.js` gissar
  reglagen; sidan får fälten som text och svarar med index, aldrig en graf. En nod ComfyUI saknar (ett nodpaket som inte är
  installerat) kommer ur Comfys sida utan `class_type` och med fälten som `UNKNOWN`, så en fil i Comfys format med en sådan nekas med
  nodens namn och paket (`Convert.unknownNodes`): den går inte att köra senare heller, utan laddas om när paketet finns (mätt 2026-12-11). `Workflow.missing` säger vad ComfyUI saknar, och runnern
  stoppar en körning med ett värde ComfyUI inte har, också i en gren bakom en switch: ComfyUI avvisar då hela grenen och kör resten
  utan ett ord. Ett Electron-skript som använder den dolda sidan behöver `app.on('window-all-closed', () => {})`.
  **En laddad workflows egna reglage** (etapp 9, `docs/bloom-custom-nodes.md`): `draft.js` gör utkastet, samma för rutan och verktyget;
  `own-controls.js` (rent) säger vilka fält som blir reglage, och huvudprocessen kontrollerar varje värde mot nodens egna gränser;
  `local-files.js` hittar filer i en annan mapp och slår av LoRAs som saknas. En bild krävs bara när körningen använder den
  (`Own.needed`, förbi switcharna), annars får ComfyUI en tom: den kontrollerar varje nod uppströms. `own-nodes.js`: Kajibas egen
  nodmapp (`nodes` i inställningsmappen), som bara den ComfyUI Bloom startar läser. Kajiba hämtar aldrig ett nodpaket själv: det är kod.
- `launcher/`: startsidan, raden överst som erbjuder kopian av osparat arbete efter en krasch (`recover-row.js`), och raden som
  erbjuder den ComfyUI Kajiba hittar tills en är vald (`comfy-row.js`; den ligger
  över namnet, vars bokstäver når ovanför sin låda och tog klicken).
- `editors/cut`, `editors/bloom`, `editors/wave`: editorerna, flyttade hit med historiken från
  `apps/video-editor`, `apps/image-editor` och `apps/audio-editor` (2026-11-22). Varje editor har
  sin egen `CLAUDE.md` med sina regler; läs den när arbetet gäller den editorn.
- `shared/`: det editorerna och startsidan delar. `session.js` (rena regler om projektet: adressen,
  ersätta, ångra över Open project, rubrikens etikett, vilken editor en fil hör till),
  `project-ui.js` (projektrutan och ersättningsrutan), `prints.js` (fingeravtryck), `history.js`,
  `keys.js`, `help.js` (hjälpfönstrets Close help), `kajiba.css` (det som ska se lika ut i alla tre),
  `menubar.js` (menyraden), `help-menu.js` (Help-menyn och felloggens ruta), `settings.js` (Settings-fönstret), `number-box.js` (sifferrutorna), `tabs.js` (flikraders tangenter),
  `engine.js` (orden om ComfyUI i Blooms och Cuts sidhuvud, och tiden bredvid ett förlopp), `leave.js` (rutan före osparat arbete lämnas), `recover.js` (när en kopia av osparat arbete ska göras).
- **Utseendet** (John, 2026-11-23; designen i `docs/look.md`, mockups i `docs/mockups/`): `shared/theme.css`
  ger alla sidor startsidans neutrala grå; en editor har sin färg bara i detaljerna, `--accent` på
  `<html data-editor="...">` (Bloom amber, Cut rosa, Wave ärggrön; John, 2026-11-23: "bakgrunden i alla
  tre borde vara vanlig neutral"), och ett element med `data-editor` tar den färgen. Ett `[data-editor]`
  sätter bara `--accent`, `--accent-text`, en tonad vald rad (`--select`; John: "tinted chosen row är
  nog bättre ändå") och startsidans kort (`--card`, `--card-hover`, som behåller sin ton); inga grå
  (`tests/theme.test.js`). Text minst 7:1, kanter och
  accentikoner minst 3:1 (`tests/theme.test.js`). Typsnittet är Inter (`shared/fonts/`, `var(--font)`).
  Ikonerna är Phosphor Bold i `shared/icons/`, som klasser `ic ic-<namn>` i `shared/icons.css`, skriven
  av `node tools/icons.js` (CSP:n tar inga stilar i HTML; `tests/icons.test.js`).
- **Menyraden** (John, 2026-11-22: filkommandon hör hemma i menyraden, "det här är ju vår app"):
  överst i varje editor `#menus` med File, Edit, editorns egna menyer och Help sist. Fil- och
  redigeringskommandon finns bara där och som kortkommandon, aldrig som knappar i sidhuvudet
  (`tests/menus.test.js`). Alt+bokstav öppnar en meny (`data-access`, samma bokstav i editorns
  tabell som `Keys.menu`), pilarna går i den, Escape stänger. En ensam Alt gör ingenting, så Blooms
  Alt+mushjul fungerar; därför är det inte Windows egen menyrad. Panelen öppnas direkt under sin rubrik
  i alla editorer (John, 2026-11-23). Ett klick utanför stänger (`data-dismiss="outside"` i alla tre); en
  meny med `data-stay-for="<väljare>"` står kvar för klick där (Blooms Crop för bilden). Pekar man på en
  annan rubrik öppnas den; ett klick i samma rörelse (under en halv sekund, `sameMove`) håller den öppen,
  ett senare klick stänger. Efter Escape eller ett kommando går fokus till rubriken eller dit det var, utom när
  editorn har en egen regel och tar händelsen `menuleave` (Wave). `tests/menubar.e2e.test.js`.
- **Help är en meny** i alla tre (John, 2026-12-09): Help (F1, också utanför menyn) och Error log, båda i
  `shared/help-menu.js`. Error log visar dagens fel med datum och klockslag, en flik per logg (Bloom och Cut: ComfyUI och sin egen).
  Loggarna är filer i inställningsmappens `logs/`, en per dag och sort (`main/log.js`, högst 1 MiB om dagen), så rutan är tom
  varje ny dag och inget raderas. ComfyUI-fliken skriver huvudprocessen (runnerns fel med nod och traceback, en motor som inte
  startar med slutet av dess utskrift); editorns flik är varje fel i statusraden (`KajibaErrorLog.report`) och det sidan inte
  fångade. Ett nytt ställe som visar ett fel utan statusraden rapporterar det också.
- **Settings** (John, 2026-12-11; `docs/settings.md`): sist i File-menyn i alla tre, och Ctrl+, (`Keys.COMMON`) var man än är, i
  `shared/settings.js`. Fliken General är svitens (`docs/first-run.md`): Projects, Pictures (Blooms bilder utan projekt), ComfyUI och
  Forge, som huvudprocessen väljer i en dialog, kontrollerar (`Settings.check`) och sparar i `settings.json` direkt. Projects och
  Pictures räknas genast (Projects byts aldrig under ett öppet projekt: dess Save skulle skriva i den nya); ComfyUI och Forge läses när
  Kajiba startar, så fönstret säger att en ny räknas från nästa start, utom en ComfyUI som väljs innan Bloom startat någon. En editors egen flik är dess markup, `#settings-<editor>` i
  `index.html`, som flyttas in i fönstret första gången: kontrollerna behåller id och kod. En sällan ändrad inställning flyttas dit i
  stället för att ta plats i panelerna; ett fel om den visar den med `KajibaSettings.reveal`. Cut och Wave har bara General än.
  `tests/settings.e2e.test.js`.
- **Hjälpen** öppnas i ett fönster per editor (`main/main.js`, `helpOf` i `paths.js`); F1 igen
  visar samma fönster, och ett hjälpfönster går aldrig vidare till en editor.
- `tests/`: appens egna tester; `*.e2e.test.js` startar den riktiga appen under Playwright
  (`tests/helpers/app.js`).
- `tools/shot.js`: skärmbilder av appen i Johns fönsterstorlek (sidan 1707 × 889). `tools/engine-load.js` och
  `tools/engine-prints.js`: hur tung Waves ljudmotor är, och om en ändring hörs (Waves `CLAUDE.md`). `npm run workflow -- <fil>`
  (`tools/workflow.js`): Load workflow från kommandoraden, samma kod; hur det används står i skillen `comfy-workflow`.
- **Ikonen** (John, 2026-11-23): K:et ur namnet, i Science Gothic Black, i editorernas tre färger
  uppifrån (Cut, Bloom, Wave, lästa ur temat), hoptryckt till 85 % av bredden och utan luft så att den
  är lika stor som grannarna i aktivitetsfältet, på genomskinligt (hans aktivitetsfält och skrivbord är
  mörka). `node tools/icon.js` ritar den i appens sida och gör `shared/icon.ico` (16–256, fönstrets och
  genvägens ikon) och `shared/icon.png`; sedan `npm run package`. I en .ico läser Windows
  PNG bara vid 256; de mindre storlekarna är 32-bitars bitmappar (`tools/ico.js`), annars visar
  genvägen ett tomt ark. `Kajiba.exe` har fortfarande Electrons ikon i
  Utforskaren; att byta den kräver ett verktyg som skriver om exe-filen.

## Hur det hänger ihop

- **Sidorna körs som i en webbläsare:** `contextIsolation`, `sandbox`, ingen Node. De serveras som
  `kajiba://app/<sökväg>`, inte `file://` (en `file://`-sida har inget eget ursprung, och Chromium
  håller inne workers och fetch för den). Bara `launcher/`, `editors/` och `shared/` serveras, och
  aldrig `tests/`, `docs/` eller dolda mappar (`main/paths.js`, `tests/paths.test.js`).
- **Ingen menyrad** (`Menu.setApplicationMenu(null)`): editorerna har sina menyer i sidan. Det tar
  också bort Electrons Ctrl+R, som tömmer en editor utan att fråga, och lämnar inget för en ensam
  Alt att aktivera (Bloom använder Alt+mushjul).
- **Osparat arbete frågar i Kajibas egen ruta** (`shared/leave.js`, John, 2026-11-23: Windows ruta lät
  och var konstigt formulerad): "Save changes before leaving?" med Save, Don't save och Cancel, i
  editorns tema. Editorn kopplar in den med `KajibaLeave.attach({ unsaved, save })`; ett jobb på minuter
  som skulle stoppas (Cuts Create) frågar först med `running`, Stay eller Leave. Huvudprocessen vet aldrig vart en länk går (`will-prevent-unload` har ingen adress, och Windows ruta kommer före
  den), så rutan fångar länkklicket i sidan, och fönstrets `close` stoppas i `main.js` och lämnas
  till sidan (`kajiba.window.onCloseRequest`, `close`). Allt annat som lämnar en sida (ett tests
  `page.goto`) möter `beforeunload` och huvudprocessens tysta reservruta, Leave eller Cancel.
  `before-quit` (också testernas `app.close()`) lämnar utan att fråga. `tests/leave.e2e.test.js`.
- **Kopian av osparat arbete** (John, 2026-12-13; `docs/recovery.md`): medan arbetet inte finns i ett projekt håller sidan en kopia i
  inställningsmappens `recovery/` (`main/recovery.js`, upplagd som ett projekt), gjord när arbetet legat stilla eller efter 30 s, och
  startsidan erbjuder en som blev kvar. Regeln när är `KajibaRecover.attach`, samma för alla tre; editorn säger bara vad som är i den.
  **En export räknas som sparat när man lämnar, men inte för kopian** (lagren, klippen och ljuden finns bara i minnet). `now()` ger
  värden som aldrig ändras på plats: samma värden är samma arbete. Det som tar tid görs utanför sidans tråd eller i bitar, och mäts.
  `Files.writeWhole` skriver till disken före namnbytet, annars kan en blåskärm lämna nollor. `tests/recovery.e2e.test.js` stoppar
  appens processträd på riktigt och startar om på samma mapp (`launch({ userData })`).
- **Länkar ut** öppnas i standardwebbläsaren; hjälpsidorna öppnas i ett eget fönster. Det enda fönster en sida själv får öppna
  (`window.open`) är Blooms bildvisare (`isViewer`); den hör till sidan som öppnade den och stängs när den sidan går.
- F12 öppnar utvecklarverktygen, bara när appen inte är paketerad.
- **Sifferrutorna är textrutor** (`type="text" inputmode="decimal"`, `shared/number-box.js`): en
  `type="number"` skriver decimaler med Windows eget tecken ("0,5" på Johns svenska Windows), vad
  `lang` eller `--lang` än säger (uppmätt med fem värden 2026-11-22). John ville ha punkt, "så länge
  inputen valideras korrekt". `NumberBox` tar bara siffror, en punkt och minus där min är under
  noll, gör ett komma till punkt, och stegar med upp och ned inom min och max. En ny sifferruta
  skrivs likadant; kod frågar `NumberBox.is(el)`, CSS väljer `input[inputmode="decimal"]`.
  Pilar att klicka på bredvid en ruta (John, 2026-12-05) är knappar med `data-step="1"` eller `"-1"` och
  `data-box="<rutans id>"`: de stegar som upp och ned (Shift: tio), tar inget fokus och är inga tabbstopp
  (`tabindex="-1"`), eftersom upp och ned i rutan gör samma sak. Varje steg ger `input`, `step` och `change`, som en
  `type="number"` gjorde: Chromium ger inget `change` för ett värde som kod satt, inte heller när rutan lämnas, så Cuts Frame rate
  tog aldrig ett steg (mätt 2026-12-10). Chromiums eget `change` när rutan lämnas med samma tal sväljs, så att det kommer en gång.
  Alla tre sidorna har `data-arrows` på `<html>` (John, 2026-12-10: "varje input-fält för siffror [ska] ha pilar ... om den inte redan
  har en slider", och "Ja, alla tre"): varje sifferruta utan reglage får två små pilar i högerkanten (`NumberBox.arrows`: rutan läggs
  i en `.spin`, utseendet i `kajiba.css`). Ett reglage hör till rutan med `data-box="<rutans id>"` eller genom att stå i rutans
  förälder; en ruta med egna pilknappar (Waves Length i Compose) behåller dem. En CSS-regel som träffar rutan som barn
  (`label > input`) träffar den inte längre: skriv `label input`, och låt `.spin` ta rutans `flex` där rutan ska fylla raden. En
  editors regel för knappar med id (`#modebar button`) väger tyngre än pilarnas: undanta `.spin > button`. En pil som klickas tar
  inget fokus, så en ruta som använder talet först när den lämnas behöver en egen väg (Composes `keepSoon`). `tests/number-box.e2e.test.js`
  håller regeln i alla lägen, och mäter att varje pil sitter i rutans kant.
  Ett tecken rutan inte tar (ett minus, ett e) får den att blinka och ger händelsen `numberrefused` med en mening som nämner rutan;
  varje editor visar den i statusraden med `NumberBox.hear`, som tömmer raden när rutan är rätt igen. En ruta som en körning nekar (Creates och Refines) står i något med `data-bounds`: då märks ett tal utanför
  min och max, eller med decimaler där rutan har `data-whole`, och en tömd ruta, när rutan lämnas; en ruta där tomt betyder något (Hires fix CFG: första passets) har `data-empty`. Gränserna i HTML är reglernas
  (`editors/bloom/tests/number-bounds.test.js`), och kod som skriver i en sådan ruta anropar `NumberBox.check`. Rutor som rättar
  sitt tal själva har inget `data-bounds`.
- **En knapp som stoppar en körning är röd** (`button.stops` i `shared/base.css`, `--stop` i temat; John, 2026-12-14): den står där
  startknappen stod, så den andra klicken i ett dubbelklick (`ev.detail > 1`) räknas inte.
- **Statusraden är en rad** i alla tre, med hela texten i hovertexten.
- **En flikrad får sina tangenter av `KajibaTabs.attach(rad)`** (`shared/tabs.js`: pilarna, Home och End, ett tabbstopp); sidan
  sätter bara `aria-selected` vid klicket. Något annat än flikar i raden (Creates kryss): ge `role="tablist"` åt ett eget element
  med `aria-owns`.

## Gemensamt för editorerna

En regel som gäller alla tre editorerna skrivs här en gång, inte i varje editor. Editorns egen fil
har bara det som är dess eget.

- **Filer genom huvudprocessen** (`window.kajiba`, `main/preload.js`), aldrig nedladdning eller File
  System Access; `<input type=file>` bara i Blooms Many files. Inget skrivs över: ett taget namn får
  en siffra (`main/files.js`).
- **Export** i ett projekt utan dialog (`projects.export`), utan projekt med `files.saveAs`.
- **En fil går till sidan som text, aldrig som ett objekt** (ett stort objekt genom IPC och `contextBridge` fryser sidan i upp till 25 s). `project.json` läses bara med
  `KajibaProject.load(namn, editor)`.
- **Spara i ett annat projekt som redan har editorns arbete frågar först** (`Session.asksBeforeReplace`),
  i sidans ruta (`KajibaProject.askReplace`), aldrig en systemdialog.
- **Ångra och gör om över Open project tar med projektet** (`shared/session.js`: `wayBack`/`projectAfter`
  i Cut, `crossing`/`projectUndone`/`projectRedone` i Bloom, hela arbetet i Wave); annars sparar Ctrl+S fel arbete
  i det öppnade projektet. **File > Close project** (näst sist i File, i alla tre) är samma sak åt andra hållet: arbetet står kvar
  utan projekt, och ångra tar tillbaka projektet (Wave: `closeOver`, och `projectFirst` så att ångra går dit före ljudets egna steg).
  Ett projektnamn i ett ångra-steg gäller bara projektmappen det öppnades ur: byts mappen i Settings glömmer stegen sina projekt
  (`Session.MOVED`, `forgetProjects`), annars kom den andra mappens projekt med samma namn tillbaka (UX-granskningen 2026-12-11-10, H1).
- **Varje kontroll har en hovertext** (`title` på kontrollen eller etiketten den står i) **och all
  text pil som markör** (`body { cursor: default }` i `shared/base.css`; fält man skriver i
  behåller textmarkören) (John, 2026-11-17). `~/.claude/skills/uicheck/editors-help-audit.js` hittar
  en kontroll utan `title`.
- **`help.html` förklarar varje kontroll**, med exempel och hela arbetsflöden (John, 2026-11-17), i en
  post `<dt data-for="id id">Namn, Namn</dt>` med namnen som på sidan; `tests/help.test.js` gör en
  kontroll utan post, eller ett id som inte finns, rött. Varje påstående läses ur koden eller provas.
  Avsnittet "With the other editors" är samma text i alla tre; editorn nämner sig själv utan länk
  (`tests/help-together.test.js`).
- **Kortkommandon finns bara i editorns `src/keys.js`**, en tabell på `shared/keys.js` som `keydown`
  frågar med `Keys.action(tabell, ev)`. En ny genväg är en rad i tabellen och en rad i hjälpens
  tangentavsnitt (`<kbd>Ctrl</kbd>+<kbd>Z</kbd>`), annars är `tests/help.test.js` rött.
- **Ett test ställer in fönstret med `sizePage`** (`tests/helpers/app.js`), som också kontrollerar storleken och väntar tills sidan
  ritats för den: utanför skärmen missar `useContentSize` och `setContentSize` med fönstrets kanter, så storleken nås med `setSize`
  och uppmätt ram (också i `main.js` för testappens fönster). De vanliga storlekarna står i `tests/helpers/sizes.js`.
- **Ett mindre fönster ritar sidorna mindre** (`main/fit.js`; John, 2026-12-06: "Ja, rita mindre"): zoomen är
  `min(1, bredd / 1707, höjd / 889)`, sidan i Johns maximerade fönster, och aldrig större. Varje editorsida har alltså Johns yta
  (på en halv procent när, `NEAR`: en zoom strax under 1 gör bara texten suddig), och layouten provas bara där. Chromium har en zoom
  per ursprung, så hjälpfönstren (också `kajiba://app`) ritas i huvudfönstrets zoom, vilken storlek de själva än har; hjälpen får rulla.
- **En canvas i skärmens pixlar rensas och fylls hel i sina egna pixlar** (`setTransform(1, 0, 0, 1, 0, 0)`, `clearRect(0, 0,
  canvas.width, canvas.height)`, sedan skalan igen). Med zoom är dess CSS-storlek gånger skärmens skala sällan ett heltal, och en
  rensning i CSS-px lämnar sista raden halvt kvar, så att en rörlig linje drar spår. `tests/canvas.e2e.test.js` hittar varje sådan själv.
- **Ett exempel i hjälpen provas i appen klick för klick** innan det skrivs (2026-11-29: Composes exempel gick inte att bygga).
- **En knapp som sparar eller tar bort gör `busy` till falskt först när listan är läst om**, annars gör ett andra Enter det en gång till.
- **En meny som börjar med en ruta** får `data-focus="<rutans id>"`: rutan får fokus med texten markerad. Annars går Alt+bokstav till
  första kommandot, som aldrig får vara en borttagning. En meny som börjar med ett val (Waves Generate: Tone eller Game sound) får
  `data-focus` på den intryckta knappen, och sidan flyttar det när valet ändras (`tests/menus.test.js`).
- **Det en meny skriver i sina rutor när den öppnas skrivs när `open` ändras** (en `MutationObserver`), aldrig vid `toggle`, som kommer en
  uppgift senare: det man hunnit skriva skrevs över (Waves Preset-meny, 3 gånger av 150 i ett prov 2026-12-06).
- **Ingen panel eller verktygskolumn får behöva rullas** i Johns fönster (sidan 1707 × 889; John,
  2026-11-17), varken på höjden eller i bredd, och sidhuvudet är en rad. `tests/panels.e2e.test.js`
  håller det med material, namn på 80 tecken och varje fällbar grupp öppen i tur och ordning.
- **Efter varje etapp körs `uicheck` och `codecheck`** (John, 2026-11-16) innan etappen räknas som
  klar, i vilken editor det än gäller.
- **`src/app.js` är bara gränssnittet:** en ny regel eller uträkning läggs i en ren fil i `src/` med test.
- **Mutationstest:** `node ~/.claude/skills/safetynet/mutate.js <worktree> <lista.json> --in editors/<editor>`
  kopierar hela repot och kör `node --test` i editorns mapp; sökvägarna i listan räknas från roten.

## Köra och prova

- **Kommandot till John** startar appen fristående: `Start-Process "C:\CKG\apps\kajiba\node_modules\electron\dist\electron.exe" "C:\CKG\apps\kajiba"`.
  Med `&` i Claude-appens terminal hänger Kajiba på terminalen och stängs när Claude-appen startar om (2026-12-02: såg ut som en krasch).
- `npm start` startar appen. `npm test` kör alla tester, också editorernas och e2e-testerna. **En ändring i `shared/`, `main/` eller i
  hur filer läses provas med alla editorers tester**, inte bara e2e (Blooms node-tester har egna ersättare för `KajibaProject`).
- **Sviten körs i CI, inte på Johns dator** (John, 2026-12-07: "Kan e2e-testerna lämnas över till Github istället? CI-tester
  vid merge eller nåt?"; samma dag stannade datorn med blåskärm under en lokal körning utan gräns). `.github/workflows/tests.yml`
  kör testerna en fil åt gången på GitHubs Windows-maskin vid varje PR mot main (och för hand, då alla: Actions, Tests, Run workflow), och
  blir rött om något annat än provet av den paketerade appen hoppas över. **Minuterna räcker inte till allt** (John, 2026-12-11:
  "Tror vi kör för mycket CI-tester"; 1 841 av 2 000 i december, en Windows-minut räknas dubbelt och en hel körning tar 24 minuter,
  Wave 15 av dem): en PR kör bara det den rör och stannar vid första röda filen (`tools/ci-tests.js`, `tests/ci-tests.test.js`). Bara
  en editors mapp ändrad: dess tester och `tests/`; något annat än Markdown utanför editorerna: allt. Kör testfilerna för ändringen
  lokalt med `KAJIBA_SLOW_FRAMES=150` innan PR:en öppnas, och pusha inte till en öppen PR för varje litet steg: varje push är en körning. Lokalt körs bara testfilerna för ändringen, högst 4 åt
  gången (`--test-concurrency=4`), och e2e-filerna tas bort ur ett glob för enhetstester. En ny push på samma gren avbryter den förra körningen.
- **Samlingsgrenen `develop`** (John, 2026-12-11: "Man kan ju även skita i att göra en PR för varje branch"; 22 körningar den dagen,
  en per liten önskan): en arbetsgren görs från `develop` med `node tools/worktree.js add <namn>` (kopian i
  `.claude/worktrees/<namn>`, med `node_modules` på plats) och mergas in i `develop` lokalt, utan PR, när ändringens testfiler är
  gröna lokalt med `KAJIBA_SLOW_FRAMES=150`; sedan pushas `develop`, och `node tools/worktree.js remove <namn>` tar bort kopian och
  grenen. Det körs utanför kopian, och nekar när något skulle gå förlorat (också filer git ignorerar, som en rapport i `docs/`); städa aldrig för hand. En PR `develop` → main öppnas när en ändring är klar, utan dagsgräns så länge repot är publikt (John, 2026-12-13: "Du kan köra CI:n förresten, vi är ju public. En gång per dag-regeln gäller bara efter nyår när det är private igen"), och mergas när CI är grön (John, 2026-12-07: "Merge alltid när CI är grön") med
  `gh pr merge --merge`, **aldrig `--delete-branch`**: `develop` står kvar. Kajibas mapp (`C:\CKG\apps\kajiba`) står på `develop`, så
  exen från `npm run package` där är det senaste, och den ska inte bytas till en annan gren. Repot är publikt till nyår (gratis CI);
  sedan privat igen, och då högst en körning per dygn ur kontots 2 000 minuter.
- `npm run package` bygger `out/Kajiba/`, som Johns skrivbordsgenväg startar. Har han Kajiba
  öppen fallerar det med EPERM: be honom stänga appen, bygg ingen omväg.
- **Grönt här och rött på GitHub:** kör testfilen med `KAJIBA_SLOW_FRAMES=150` (`tests/helpers/app.js`), som gör varje bild i sidan
  så mycket senare. Ett test som läser sidan efter en ändring väntar på bilden (`now()`, eller två `requestAnimationFrame`), och ett
  test förväntar sig det som händer i människotakt, inte det som bara Playwright hinner före en bild (2026-12-08: fyra sådana).
  En jämn fördröjning döljer ett läge som GitHub hann rita mellan två steg (ångra ritat, gör om inte): stoppa då in en väntan på
  bilden efter det första steget och kör med fördröjningen. Läs sidan genom en hjälp som väntar, aldrig med en bar `getAttribute`.
  **Det som går i verklig tid** (ett spelhuvud, en inspelning, en timer) ger provet marginal i sekunder mellan två steg: GitHubs maskin
  kan stå still mer än en sekund mellan två Playwright-anrop (2026-12-11: Waves Replace-prov hade 1,1 s från Ctrl+R till noten det
  kontrollerade, och spelade över den). Räkna ut marginalen i provets kommentar.
  **Varje handling ett test gör väntar en uppgift** (John, 2026-12-11, efter en röd körning där Escape stängt en ruta vars
  `close` kom en uppgift senare): sidans, tangentbordets och musens handlingar och en locators (`ACTIONS` i `tests/helpers/app.js`),
  så att det sidan sköt upp i en timer eller händelse har hänt när testet läser. Det som ritas med nästa bild (`onShow`, Compose,
  ett handtag) väntar fortfarande på bilden (`now()`). `tests/waits.test.js` gör ett nytt anrop rött tills det står i `ACTIONS`
  eller i testets lista över det som inte är en handling; `tests/waits.e2e.test.js` visar att väntan sker.
- **Ett mätskript väntar på resultatet det mäter** (`waitForFunction` på det tillstånd som ska
  ändras) och skriver ut värdet före och efter. Två gånger 2026-11-22 läste mitt skript innan
  filtret kört, eller satte en kryssruta som en omritning sedan återställde, och siffrorna såg
  rimliga ut. Lika siffror i två körningar eller en orimligt snabb körning betyder att inget hände.
  En växlare (Loop, Metronome, en kryssruta) läses före klicket, aldrig klickas blint: Loop är på från början,
  och 2026-12-02 stängde mitt prov av den och blev rött trots en riktig rättning.
- **Testappar syns och hörs aldrig hos John:** `tests/helpers/app.js` startar med `KAJIBA_QUIET=1`
  (fönstret utanför skärmkanten, utan fokus, inte i aktivitetsfältet; `main/main.js` stänger av
  Chromiums strypning av dolda fönster så de ritar ändå, och ljudet i dem), och varje testapp svarar Leave på huvudprocessens
  reservruta från början (`answerLeave`; `globalThis.__asked` räknar den, så ett test kan visa att
  den aldrig kom). Den som startar Electron på egen hand sätter `KAJIBA_QUIET=1`.
  2026-11-22 täckte tre agenters testkörningar hans skärm med fönster och riktiga dialogrutor.
  `launch({ visible: true })` visar fönstret när man vill titta. **Ett testfönster flyttas aldrig**, bara dess storlek ändras
  (`setSize`): Windows lade ett som flyttades 37 px, fortfarande utanför skärmen, på (0, 0) hos John (2026-12-06). En sida kan
  inte flytta sitt fönster (`content-bounds-updated` stoppas i `main.js`).
  **En testapp stängs med `app.close()`** (eller `close()` ur `launch`), också i ett mätskript: `app.process().kill()` och
  `process.kill(pid)` stänger bara den yttersta processen på Windows, och resten blir kvar (två gånger 2026-12-01 och 12-02).
- **Prova i appen, inte i Chrome:** Claude in Chrome når inte en Electron-app. Playwright styr den
  (`tests/helpers/app.js`), och `node tools/shot.js <mapp> <sökväg>` ger skärmbilder.
- I e2e-testerna: Playwrights `page.click` väntar på en sidbyte som aldrig kommer när appen nekar
  en navigering eller när Stay svarats; klicka då inifrån sidan (`setTimeout(() => el.click())`),
  och lägg ett prov som nekar en navigering sist.

Allt på engelska i kod och UI, inga em-dashes i det som visas. Clean code gäller: regler i rena,
testade filer, en sak på ett ställe.
