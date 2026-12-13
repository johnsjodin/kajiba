# Wave

Ljudeditorn i Kajiba (hette Audio Editor), Johns lilla ljudredigerare för spelljud. Vanilla JS,
ingen build. Körs bara inuti Kajiba, som `kajiba://app/editors/wave/index.html`, öppnad från
startsidan.

## Filerna

**Wave blir hela ljudkittet** (Edit, Compose, Sound, Mix). Designen och etapperna: Kajibas
`docs/wave-compose.md`, som läses före en ändring i Wave.

Varje fil direkt i `src/` utom `app.js` är ren: inga webbläsar-API:er, mönstret
`(function (root) { ... root.X = api; module.exports = api })(globalThis)`, så att samma fil laddas
som klassiskt skript i sidan och med `require` i node-testerna. En fil som behöver en annan tar den
från `root` först och `require` sedan (som `fx.js` tar `DSP`).

- `src/dsp.js`: signalbehandling på `Float32Array`-kanaler (klipp, reverse, fade, gain, omsampling,
  WSOLA-tidssträckning, pitch). Funktionerna ändrar aldrig sin indata, och ångra-historiken bygger på det.
- `src/fx.js`: effekter och generator (tystnad, kanaler, sömlös loop, filter, bitkross, eko, rumsklang,
  inblandning, ton, brus, svep). Kastar aldrig på dålig indata: tal kläms in, ett sampel som inte är
  ett ändligt tal räknas som tystnad i allt som har minne.
- `src/sfxr.js` (`WaveSfxr`): Generates spelljud, sfxr:s modell efter jsfxr (Kajibas `docs/wave-sfxr.md`). `make(sort, frö)`,
  `mutate(inställningar, frö)` och `render(inställningar)`; varje slump kommer ur ett frö, så samma inställningar ger samma sampel,
  brus också. Alltid 44100 Hz och mono; ett ljud som skulle gå över 1 sänks som helhet, inget klipps.
- `src/wav.js`: WAV-kodning (16 bitar), samplingsfrekvensen ur huvudet och var ljudet ligger i en fil (`layoutOf`, som bara läser
  styckenas huvuden och bara tar okomprimerat ljud, eftersom platsen den räknar ut annars inte stämmer).
- `src/loudness.js` (`WaveLoudness`): hur starkt ett ljud låter (LUFS enligt BS.1770-4, K-viktning för varje frekvens,
  mätt mot FFmpegs ebur128 i `tests/loudness.test.js`) och vad Normalize gör (`normalizing`: dB topp eller LUFS, nekar det som skulle klippa).
  Under `LOWEST_RATE` (8000 Hz) ger den `null`: hyllan vid 1,7 kHz håller inte under 3364 Hz. `measuring` mäter i bitar;
  sidans Loudness mäter ett långt ljud så, mellan bildrutorna, och bara medan det visas (`showLoudness` i `edit/controls.js`).
- `src/mp3.js`: vad MP3-kodaren får (högst två kanaler, en frekvens en MP3 kan ha, annars 44100) och i
  vilka bitar (1152 sampel). Kodaren skickas in (`lamejs.Mp3Encoder` i sidan, en attrapp i testet).
- `src/sel.js`: markör och markering (ankare, rörlig ände, pilar, Shift+klick), `range` (markeringen
  eller hela ljudet) och `afterEdit` (platsen efter en ändring).
- `src/view.js`: vyn `{ start, spp }`: klämning, hela ljudet, zooma till en del, visa ett sampel,
  "visar allt", hjulet, + och -, panorering, rullisten, linjalens steg, pilarnas steg.
- `src/play.js`: vad Play spelar (markeringen, från markören, loop), spelhuvudet i en loop, Previews del.
- `src/params.js`: vad en effekts fält betyder (talen effekten får och texten i statusraden).
- `src/len.js`: Length-verktygets siffror. `src/clock.js`: tid som `m:ss.mmm`.
- `src/keys.js`: Waves kortkommandon, en tabell per läge (`TABLES`: `WAVE_KEYS` i Edit, `COMPOSE_KEYS`, `SOUND_KEYS`, `MIX_KEYS`), på `Keys.COMMON` och `Keys.FILES` ur
  `shared/keys.js`, och `BUTTONS`: knapparna vars hovertext nämner ett kortkommando.
- `src/project.js` (`WaveProject`): filer och projekt som regler. Vägen en fil öppnas (`steps`:
  webbläsarmotorn eller FFmpeg), öppningsdialogens filter, felmeningen utan FFmpeg, namnet på
  projektets egen WAV (`editName`), vad `project.json` håller (`record`, `read`), vad Open project
  gör när en fil saknas eller ändrats (`plan`), vad sparningen säger (`savedText`), krockar vid Save pieces.
- `src/sounds.js` (`WaveSounds`): det som är öppet som regler (`work`: ljuden och låten). Ett ljud, lediga namn, vad som
  visas när ett stängs, vad som är osparat (`unsaved`), om det finns en låt (`hasSong`), om inget gjorts sedan projektet
  öppnades (`untouched`), minnet för ångra (`fitUndo`).
- **Låten som regler:** `song.js` (`WaveSong`: en ny låt, `song.json` läst och kontrollerad, varje ändring,
  `changes`: vad motorn behöver få), `notes.js` (noterna i en bana), `compose.js` (`WaveCompose`: var man är, `work.at`),
  `parts.js` (zoner och pads som spelar ljud: var ett ljud används, vad som saknas, zonernas tangenter, samplerns lager), `points.js` (platserna
  som följer med en redigering), `kit.js` (startkitet, vilken sorts trumma ett namn säger: `kindOf`, `heightOf`, och GM-namnet en SoundFont-trumma får när dess eget inte säger någon sort: `drumName`, utom i program 48 och 56), `lanes.js` (banornas bredd och tangenter), `typing.js` (tangentbordet som piano), `transport.js` (var man hör att
  låten är, och det man spelar in), `knobs.js` (reglagens skala och text, samma överallt), `controls.js` (**alla instrumentens reglage i en tabell**, med id:n som aldrig
  ändras eftersom automationen använder dem), `curves.js` (bilderna av vad motorn gör, testade mot motorn), `factory.js` (Waves egna
  förinställningar) `soundfont.js` (`WaveSoundFont`: instrumenten i en `.sf2`, och ett av dem som en förinställning), `sfz.js` (`WaveSfz`: en mapp med `.sfz`-filer, och en av dem som en förinställning), `presets.js` (`WavePresets`: läsa, ladda, spara och om spåret ändrats sedan dess), `automation.js` (kurvorna i låten och deras punkter), `effects.js` (**remsorna och alla
  effekter i en tabell**), `pictures.js` (effekternas bilder, testade mot motorn), `rendering.js` (vad Render gör), `packing.js` (Make sample, Merge, Update
  och Unpack), `fingerprint.js` (när något har ändrats) och `chop.js` (anslagen, skivorna och beatet). En låt ändras aldrig på plats:
  det som inte ändrats är samma objekt, och ångra, `changes` och "osparat" bygger på det.
- **Sidans egen kod** rör DOM:en när den laddas och går inte att ladda i node, så **en regel där är otestad**.
  Filerna delar det andra behöver genom `WaveApp`: överst tar en fil det den behöver ur filerna före, sist lägger den
  till sitt eget, och det som kommer ur en senare fil anropas som `App.namn()` (`tests/scripts.test.js`).
  - `src/shell/base.js`: läget (`state`; `doc`, `history`, `sel` och de andra fälten är det visade ljudets),
    statusraden, menyerna, det alla använder (`showItems` gör rader en gång och ändrar dem sedan, så att inget
    flyttar sig). `src/shell/modes.js`: lägena. `src/shell/rows.js`: listornas rader (val, pilar, drag).
    `src/shell/pick.js`: en knapp med en lista att lägga till från (**aldrig en `<select>` som lägger till något direkt**: där väljer varje pil). En `<select>` som ersätter (spåret, Shape) går, när pilarna blir ett ångra-steg.
    `src/shell/job.js`: ett jobb med framsteg och avbrott (`runJob`, för Render, Make sample och Merge; `away`, för Edits Length och Pitch,
    som räknas i Workern med `EngineHost.change` så att sidan inte står still). `edit()` och `preview()` tar då en `fn` som ger ett löfte, och
    kanalerna som skickas dit lämnas över: skicka en kopia (`DSP.crop`). Ett jobb gör Edits paneler och ljud, och de andra lägenas delar,
    `inert` från början (`updateCompose`), men syns (dämpat, Cancel, procenten) först efter `SHOWN_AFTER` (300 ms), så att ett kort inte
    blinkar. Render-knappen blir Cancel bara för en rendering (`isRendering`). Escape stänger en öppen meny före ett jobb. `src/shell/projects.js`: spara och öppna projekt.
    `src/shell/copies.js`: kopian av osparat arbete (WAV i bitar, `WAV.encodeWavSlowly`; ett exporterat ljud har `outDoc` tills projektet sparats).
  - `src/edit/`: Edit. `doc.js` (ljudet, historiken, hur en ändring görs), `screen.js` (vågformen, vyn, musen),
    `player.js` (uppspelning, Preview), `files.js` (öppna, exportera), `controls.js` (`updateUi`), `tools.js`
    (verktygen), `generate.js` (Generate: Tone och Game sound), `split.js`, `tabs.js` (ljudens flikar, Duplicate).
  - `src/compose/`: Compose. `store.js` (låten och dess ångra), `player.js` (uppspelning och toner för hand),
    `record.js` (pianot och inspelning), `lists.js`, `fields.js`, `lanes.js` (banhuvudena, och `showCompose`),
    `grid.js` (bilden), `curve.js` (automationsbanan), `pack.js` (Make sample och Merge), `mouse.js`, `commands.js` (tangenterna, notrutan).
  - `src/sound/`: Sound. `controls.js` (knoppar, reglage, val och bilder att dra i), `source.js` (ett inspelat ljud: vilket, vågen
    och linjerna, samplerns zoner), `cards.js` (korten för varje instrument), `slices.js` (Chop), `mode.js` (kitets lista, tangenterna längst ned, och vad som visas), `presets.js` (listan till vänster och menyn Preset).
  - `src/mix/`: Mix. `chain.js` (listan med effekter, också i Sound), `strips.js` (remsorna, mätarna och vad som visas), `effect.js` (den valda effekten),
    `render.js` (Render, och `updateCompose`).
  - `src/app.js`: skalet, sist: menyernas knappar, tangenterna, starten. `window.AudioEditor` finns för prov (`setDoc(chs, sr, name)` laddar
  en signal utan fil, `setMix`, `select(s, e)`, `build('wav'|'mp3')` och `buildPieces()` ger
  exporten utan spardialog, `ready` är löftet om att FFmpeg-frågan och `?project=` är klara,
  `unsaved()`, `state`).
- `src/engine/`: **låtarnas ljudmotor**, som bara Compose använder. Filerna i `files.js` (`CORE`, i
  laddningsordning) är rena och körs i en AudioWorklet (live, `worklet.js`), en Worker (Render, `render-worker.js`) och
  node. `host.js` är sidans väg dit. Regler, med test i `tests/engine/`:
  - **Ingen klocka, ingen egen slump** (`random.js`, med startvärde), **inga objekt medan den spelar** (block, noter).
  - **Live och Render är lika på varje sampel** (`tests/engine.e2e.test.js`), utom limiterns väntan, som Render klipper
    bort, och det som går över full nivå utan limiter. Därför börjar Play alltid från noll.
  - **Motorn litar aldrig på en låt:** `song.js` har omfånget för varje värde (också för reglage och förinställningar),
    och `setSong` kontrollerar och kopierar hela låten innan något ändras. En ny inställning får sitt omfång där. Live
    går aldrig över ±1, vad låten än säger (`worklet.js`, `tests/engine/safe.test.js`).
  - **Allt som sparar sin egen utsignal går genom `calm()`**, annars blir tystnad dyrare än ljud (`tests/engine/tiny.js`).
  - **Det som ändras medan det spelar går jämnt** (`Ramp`, `Svf`), annars klickar det.
  - **Automation** (`automation.js`, kurvor i mönstret): id:t är vägen i spåret. `strip.js` binder kurvorna, flyttar dem en gång per block och nollställer dem vid
    Play. Det rösterna spelar växlar mellan två färdiga kopior, så inget skapas medan den spelar. En effekt rör sig högst `LEAP` per block.
  - **Allt som minns något nollställs i `reset()`**, också det som sätts varje block (`vowelShift`). Testerna spelar om låten från olika ställen och jämför med Render.
  - **Mät i appen, aldrig bara i node:** en syntändring var lika snabb i node men 2,6 gånger långsammare i appen.
    `node tools/engine-load.js` i Kajibas rot efter varje ändring i motorn (värsta låtarna på högst 50 % av realtid, och inga avbrott, inte heller medan en ratt vrids).
  - **En ändring som inte ska höras ändrar inget sampel:** `node tools/engine-prints.js save` före och `check` efter.
  - **Inspelade ljud** görs klara i Workern (`recorded.js`, `prepare`) innan ljudtråden får dem, i flera storlekar.
- `vendor/lame.min.js`: lamejs 1.2.1 (LGPL-3.0) för MP3. Enda beroendet; exporterar inget i node.
- `index.html` laddar skripten i beroendeordning; `tests/scripts.test.js` kollar att varje fil i `src/`
  laddas och efter det den använder (varje `need(...)` läses ur koden).

## Regler

- **Sidhuvudet:** Volume ligger där med avsikt (John). Menyraden (svitens, se Kajibas `CLAUDE.md`):
  File (Open file, Open project, Save project, Save project as, Export WAV), Edit (Undo, Redo, Cut, Copy, Paste, Paste as mix),
  Generate, Channels, Split och Help sist; Alt+F, E, G, C, S, H. Ett nytt sällsynt verktyg blir en
  meny där (`details.menu`, en öppen åt gången). Export finns också som WAV- och MP3-knapparna i
  högerpanelen. Efter menyerna kommer projektets namn (fast bredd), filnamnet och "Applies to". Ett
  nytt element i sidhuvudet: mät igen.
- **Filer** (svitens regel): sökvägen hör till ljudet (`source = { path, entry }`), så att Save project kopierar in rätt fil.
- **Öppna en fil:** en video går först till FFmpeg (`kajiba.media.toWav`), annat ljud till
  webbläsarmotorn och till FFmpeg när den misslyckas (`WaveProject.steps`). Utan FFmpeg bara
  motorn, och felet säger det (`openError`). FFmpegs sista rad för en fil utan ljud är "Error
  opening output files", så `soundOf` frågar `media.probe` innan den säger "there is no sound in it".
- **Lägena** (Edit F2, Compose F3, Sound F4, Mix F5): allt med `data-mode` på sidan finns bara i sitt läge (eller sina, `"compose sound"`), och en meny i ett annat läge
  finns inte för `menubar.js`. Alt+bokstav är samma meny i alla lägen. I Compose, Sound och Mix spelar bokstäver och siffror
  (`event.code`), så inget kortkommando är en av dem ensam. En öppnad fil visas i Edit, ett projekt med en låt i Compose.
  Play song och Loop pattern syns i Edit först när det finns en låt (Wave får inte bli krångligare för små klipp).
- **Bara `store.js` (och `player.js` medan det spelar) ändrar `work.at`, och bara `store.js` `work.song`.**
  `changeSong` och `changeNotes` är ett ångra-steg var. Det som pågår (drag, reglage, skrivande, inspelning) är
  `tryChange` med samma nyckel (annars etiketten), ett steg vid `keepChange` och inget vid `dropChange`. Det som kan fortsätta strax (hjulet, första klicket
  i ett dubbelklick) sparas med `keepSoon`, aldrig med en egen timer (den sparar aldrig det som musen håller). Varje del av ett drag räknas från
  noterna som de var när det började. **Allt som pågår hör till noterna, mönstret och
  spåret där det började**, så `finish()` avslutar det (och behåller det) innan något av dem ändras: i varje ändring, vid
  ångra och spara, när man går till ett annat mönster eller spår, och när låten gör det medan den spelar. Nytt som pågår en
  stund avslutas där, och provas med något mitt i (en tangent nere, en knapp nere, halvskriven text). Tangenter som hålls
  ned är `nudgeNotes`, ett steg när de släpps; bara kommandon med `repeats` i `keys.js` upprepas. `visit` är
  att gå någonstans, aldrig ett ångra-steg.
- **Slag är noter i sidan:** `WaveSong.notesOf` och `setNotes` gör om ett slags `pad` till `key` (padens plats) och tillbaka.
  Det som ritas och pekas på är `drawnNotes()` (ett slag är en rad), och det som ändras är `notes()`, med samma ordning. `isKit()`
  avgör det som skiljer. `at.key` är då padens plats, och `at.other` minns den andra sortens plats.
- **En redigering av ett ljud flyttar platserna i låten** (`followSound` i `store.js`). Ett nytt verktyg i Edit som ändrar var något
  är i ljudet (klipper, skjuter in, sträcker, vänder) ger `moves` (`points.js`), och sin rad i `tests/drums.e2e.test.js`.
- **Ljuden till motorn** går genom `sendSounds()`, som bara skickar det som ändrats. Uppspelning väntar på dem. Krysset på ett ljud som
  låten använder stänger bara fliken (`closeTab`). Det som saknas syns i listan, banans rubrik och Sound.
- **Ett nytt reglage i Sound** är en rad i `controls.js` och en post i hjälpen. Testerna visar vad som saknas. Det som vrids på
  sätts med `setValue` och platsen det började på (`chosen()`), aldrig det som är valt nu. Det är en `turnOf` (också en som inte finns i tabellen, som
  Crossfade), så att hjul, tangenter, dubbelklick, Escape och skrivna värden fungerar likadant, och heter något eget (`fullName`).
- **Ett reglage kan gälla något annat än det valda:** `turnOf(grupp, id, { where })`, där grupperna också är `strip` och `effect`. Allt det gör går till `where()` där det började.
  En ny inställning i en effekt är en rad i `effects.js`, med en ratt, en post i hjälpen (testet visar vad som saknas) och vid behov en bild.
- **En ändring medan låten spelar skickar hela låten**, så `TrackStrip` jämför och rör bara det som ändrats, och en kurva fortsätter där den är (`bind`). Ett nytt
  minne i en remsa måste klara det: testet skickar samma låt före varje block och kräver samma sampel.
- **Ett test med kurvor använder en kontrollerad låt** (`soundOf`), annars finns inte inställningarna och kurvorna gör inget (`targetOf`).
- **En kurva hör till ett reglages id.** Allt som kan ha en kurva har ett reglage (`tests/controls.test.js`). Punkter efter mönstrets slut sparas men räknas aldrig (`playedOf`). Det som tar bort en trumma, en effekt eller ett spår går genom `pruned` (`automation.js`), och en renumrering genom `renamed`.
- **Originalen bakom Make sample och Merge** är spår i `song.hidden`, och deras noter, slag och kurvor ligger kvar i mönstren. Motorn får dem aldrig. Det som gäller *alla* spår
  (id:n, ljud som används, gränser, platser som följer med en redigering) går genom `everyTrack`, och det som tar bort spår genom `withoutTracks`.
- **Det som inte får gå förlorat kontrolleras när låten sparas** (`keeps`), och ett fält som en äldre Wave skulle tappa höjer filens version, men bara i de låtar
  som har det (`fileOf`). Vad som är fel i `packed.made` avgör aldrig om originalen blir kvar.
  Det som bara syns (låtens `key` och `scale`, ett instruments `shape`) höjer den inte: en äldre Wave tappar det, men öppnar låten.
- **Intro och loop** (Kajibas `docs/wave-loop.md`): låtens `loopFrom` är en plats i `order` som följer med sin plats (`places` i `setOrder`;
  varje ändring av ordningen skickar dem) och ger version 3. Ett ljuds loop-punkter (`doc.loop`, `{ start }` eller null) följer en
  redigering genom dess `moves` (`WavePoints.loopAfter`) och tappas, med en rad i statusen, när en ändring rör sömmen (starten eller sista
  samplet) eller när ändringarna inte ger ljudets nya längd; en redigering som ger nya (`res.loop`: Render med Loop, Seamless loop till
  slutet) ersätter dem. Export WAV skriver `smpl` med en kopia av loopens första sampel sist (Redot går till start + 1); OGG säger
  offseten i statusen, och MP3 att den loopar med ett glapp i Godot (`WaveProject.loopNote`; kodarens tystnad, mätt i Redot). Ett projekt sparar dem i `project.json` utan ny version, dess egen WAV får ingen `smpl`, och ett ljud
  som öppnas från sin källa har inga. `tests/loop.e2e.test.js`.
- **En svart tangent ligger över gränsen mellan två vita** (`WaveLanes.keys`, som ett piano). Det som fylls per tangent i en bana ritas vita först och svarta
  sedan, och en linje vid en tangents kant går där dess egen del börjar (`ownX`); annars täcker en vit tangents färg halva grannens kolumn (skalan, 2026-12-06).
- **Inget renderas utan alla ljud det spelar** (`lacking`). Ett gjort ljud som saknas gör spåret inaktuellt, så att Update gör det igen, de inre först.
- **Ett ljud som Wave har gjort** (`made: true` i `settle`) finns bara så länge låten spelar det, eller när det har en flik eller är ändrat i Edit (samma
  regel som för andra ljud, John 2026-12-06: "Ja, samma regel"). Fliken på ett ändrat ljud som låten spelar stängs först efter Kajibas ruta (`closeSound`). Vad som gör ett spår för gammalt avgör `printOfJob`: något
  nytt som hörs i ett gjort ljud ska in där.
- **Chop är bara på sidan** tills trummorna görs. Den öppna vyn tar pianots tangenter (`chopKey`, `chopPage`), Escape (`dropCut`) och ångra och gör om (`stepChop`, en egen
  historik). Allt som ändrar något går genom `asStep`. Ett drag gäller linjerna som fanns när det började.
- **En kopia av ett spår** (Make sample) har kopior av allt som ligger bakom det, och renderas med originalets id (`from || id`). Ett test av Update mäter när slagen kommer, inte
  vad som sägs.
- **Fokus efter ett kommando** som gömmer eller stänger av det som hade det: `giveFocus(...)` efter `showNow()`, bara för tangentbordet. `runJob` gör det själv (`then`).
- **Ett element som sätts in på nytt i sidan tappar både fokus och musen som drar det.** `showItems` tar därför bort det som försvinner först.
- **En SoundFont känns igen på sitt innehåll** (`print`), aldrig på filens namn. **En ändrad regel för vad som spelas mäts mot en hel riktig fil**
  (GeneralUser GS i Johns `Musik\SoundFonts`): testernas filer visade varken lager, kitens filter eller kurvan för tonhöjden (Kajibas `docs/session-log/2026-12-01.md`).
- **En SFZ-mapp** (`sfz.js`, designen i Kajibas `docs/wave-sfz.md`) läses bara överst, högst `MOST_FILES` filer och `MOST_READ` text, och tar samma plats
  som en SoundFont. Inspelningarna läses först när ett instrument laddas (`recording` i `sound/presets.js`), och en sökväg ut ur mappen blir ingen zon (`pathOf`).
  En ändrad regel mäts mot hela VSCO 2 CE (Johns `Musik\SoundFonts\VSCO 2 CE`), som har 75 filer och 3 GB inspelningar.
- **Text ur en fil läses i en takt som växer med längden:** inget reguljärt uttryck som tittar framåt eller backar från varje tecken
  (`tokens` i `sfz.js`; de förra tog timmar för 4 MB). En gräns i byte begränsar inte tiden, så ett nytt sådant läsande får ett prov med
  gjord text vid gränsen (`tests/sfz.test.js`).
- **Fyllda knappar** har en egen fokusram, och `tests/focus.e2e.test.js` hittar dem i alla lägen och räknar bildpunkter. En ny vy eller ruta med en sådan knapp läggs till där.
- **Ett e2e-test av ett exempel i hjälpen gör exakt stegen som står där**, inte ett till.
- **`takeTyped()` ger falskt när något skrivet inte gick att använda.** Det som beror på en ruta stannar då.
- **Det en bild visar av motorn räknas med motorns egen regel** (`openedTo` för filtret), så att en ändring i motorn följer med.
- **Ett nytt klassnamn söks först i alla filer:** `.cut` fanns redan, så Chops linjer ritades över hela Wave, och inget test såg det.
- **En rapport från motorn säger vad den gäller** (`turn` för Play, `choice` för den effekt som bevakas). Det som gäller något äldre visas inte.
- **Medan det spelar visas bara det som ändras** (`drawCompose`: i Compose bilden, i Sound `showPlayed`), aldrig alla reglage. Ett minne av
  vad som visas skrivs där det ritas, som all visning går genom, annars hoppas en ritning över. I Edit ritas linjalen och vågen i ett eget
  lager (`waveLayer` i `screen.js`), om bara när ljudet, vyn, storleken eller färgerna ändras; något nytt som de beror på hör till dess nyckel.
  Sounds lista görs om bara när det den visar kommer ur har ändrats (`showList`), och alla förinställningar listas en gång (`presetsOf`).
- **Poängen görs om bara när det den läser ur spåren ändras** (`EngineScore.readOf`: id, sort, pads, effekter och vilka inställningar som
  finns, inga tal), så att en ratt som vrids medan låten spelar bara skickar låten. Läser `score.js` något nytt ur ett spår, ska `readOf` ta
  med det: `tests/engine/automation.test.js` ändrar varje tal, namn och kryssruta i spåren ett i taget och kräver samma poäng.
- **Ljud som kommer med en förinställning** (`work.brought`) finns bland ljuden bara så länge låten spelar dem, och kommer tillbaka med samma id
  (`WaveSounds.settle`). `settleSounds()` går efter varje ändring av låten och när ett ljud visas i Edit. Lägg aldrig till sådana utan att registrera dem.
- **Ett ljud har en flik eller inte** (`sound.tab`; John, 2026-12-06: "Ja, bara fliken"). En förinställnings inspelningar och det Make sample och
  Merge gör har ingen (`setDoc(..., { tab: false })`), Edit sound ger en, och krysset på ett ljud som låten spelar tar bara fliken (`untabbed`).
  Ett ljud utan flik lever bara medan låten spelar det; ett med flik är ens eget om det inte är gjort och oändrat. Att spara gör inget ljud
  till ens eget. Fliken är en vy, som `shown`: den gör inget osparat. Flikraden, listan, Ctrl+Tab och Every sound går genom `WaveSounds.tabbed`.
- **Allt som laddas från disken med ljud** (egna förinställningar, SoundFonts) går genom `loadFrom()`, som frågar om plats före varje ljud. En ny källa
  ger `open()` och `sound(n)`, och kan stoppas (`beginTask`). En stor fil läses i delar (`files.part`), aldrig hel.
- **En gräns för vad en fil får kosta räknar allt som läses och provas**, inte bara det som blir något, och testet använder det som inte ger något. Små filer kan
  peka på samma rader hur många gånger som helst.
- **Om två ljud är samma** avgör `WAV.isSame` (som 16-bitars filer), aldrig de exakta samplen. Många ljud jämförs med `WaveFingerprint.isSame`.
- **En ny förinställning** läggs i `factory.js`. Testerna visar om en inställning inte finns, och håller ljudstyrkan (LUFS, örats viktning) och kitens
  nivåer. Att ladda en ändrar aldrig noter eller slag, och inget slag försvinner.
- **Waves egna förinställningar för en sampler är former** (inga ljud, `WavePresets.SHAPES`) och finns bara i Shape i Sounds rad, aldrig i listan
  (`isShape`; John, 2026-12-05). Listan har inspelade instrument och ens egna. Rutans dolda första val säger vad samplern har när det
  inte är en form, eller en ändrad form, så att ett nytt val av den laddar om den. **Spåret minns formen för sig** (`shape`, läst med
  `shapeOf`) och instrumentet under den i `preset`, som listan markerar; under en form räknas bara zonerna som en ändring av
  instrumentet (`zonesAs`). Allt annat som laddas, och Save preset, tömmer `shape`. Ingen ny filversion: en äldre Wave tappar bara namnet.
- **En samplers tangenter** delas ut efter grundtonerna tills man själv valt From eller to (`isSpread` i `parts.js`).
- **En samplers lager** (Kajibas `docs/wave-layers.md`): allt i `parts.js` som rör zoner tar en plats `{ track, layer, zone }` och gäller det lagrets
  zoner (`zonesIn`); `zonesOf` är alla lagers, och det som ändrar alla går genom `everyZone`. Ett lager skrivs som `zones` (`withLayers`), så en låt
  utan lager är samma fil som förut; en med lager är version 4. Något nytt som pekar på en zon tar med `layer`, också ångra (`moveSong`).
- **En rad med knappar där en är vald är ett tabbstopp med pilar** (`arrows` och `press`).
- **Allt Edit spelar går genom `bufferOf`** (`Play.heard`: högst ±1), eftersom ett ljud kan vara långt över full nivå (Render utan limiter).
- **Listening volume** (`shell/listen.js`) är sist, för allt som hörs: ny uppspelning kopplas till `listenGain()` (Edit)
  eller går genom `live`, aldrig direkt till högtalarna. Den är aldrig i en fil, och inget i en fil kan ändra den.
- **Uppspelningen:** motorn har låten och räknar själv. Sidan skickar bara det som ändrats (`sendSong`). Varje
  lägesrapport säger vilken Play den gäller (`turn`). Spelhuvudet och inspelningen går efter vad man **hör**
  (`heardTick`), inte efter motorn. Noter som hålls ned släpps när fönstret tappar fokus eller läget byts. Escape tystar
  allt, när det inte finns något annat att stänga eller släppa.
- **Inspelning:** Record slår på Loop pattern. Replace tar bara bort noter som fanns före inspelningen. Byter man spår
  eller mönster, eller ändrar låten på annat sätt än med reglage och rutor, slutar inspelningen.
- **En sifferruta i Compose är `numberBox`** (`fields.js`): talet används vid Enter, när rutan lämnas eller direkt med Upp och Ned
  och pilarna i kanten eller bredvid (`step`, Kajibas `CLAUDE.md`; ett steg i en ruta utan fokus, alltså ett pilklick, sparas med
  `keepSoon` i `numberBox`, så en snabb rad klick är ett ångra-steg; `tests/compose.e2e.test.js`),
  aldrig på vägen. Det som inte går nekas i ord, och Escape tar tillbaka det man skrev. `takeTyped()` före det som behöver talet (spara).
- **En meny man är klar med** (Enter i en ruta, ett kommando, Escape) stängs med `leaveMenu` i alla lägen; menyraden lämnar över den
  genom `menuleave`. Fokus går dit det var före Alt och bokstaven, med musen till rutnätet i Compose och till sidan annars, och till
  rubriken bara när man kom dit med Tab, så att Space spelar efteråt (`tests/wave.e2e.test.js`, `compose.e2e.test.js`).
- **Rutnätet rullar under en stillastående mus**, så det som beror på pekaren räknas ut när bilden ritas (`pointedAt`).
  Tangentbordets ram och markör (`cursorShown`) visas efter Tab, F6, pilar, Insert och Enter, aldrig efter pianots tangenter.
  Bara den breda banans kontroller är tabbstopp. Det som sägs om rutnätet säger också raden (`spokenPlace`).
- **Namn kortas i mitten** (`cutName`, som också säger hela namnet till en skärmläsare), eftersom slutet skiljer dem åt, och långa uppräkningar går genom `fewNames`.
- **Det som ritas** går genom `showCompose` (allt) eller `drawCompose` (bilden), en gång per bildruta. Medan det
  spelar ritas bilden varje bildruta, så där får inget räkna om hela låten (`reachOf` minns, banorna räknas om
  bara när något de beror på ändras). Breda banan visar alltid alla sina noter, och medan en not dras står banorna stilla.
- **I Compose och Sound släpper en knapp, ett reglage eller en knopp fokus efter ett musklick** (`letsGo`), så att Enter, Delete och Page Up
  gäller noterna och pianot. En rad i Sounds listor behåller det när klicket var i listan, så att pilarna fortsätter därifrån.
- **Många ljud:** Open file, drop och Generate utan ljud lägger till ett ljud, sist, i en egen flik; inget ersätts. Varje
  ljud har sin egen ångra-historik, markering och vy. Krysset tar ljudet ur listan (frågar vid osparat), eller bara
  fliken när låten spelar det, och raderar aldrig en fil. Ett id används aldrig igen.
- **Generate ger det man hörde:** Preview, New sound och Insert at cursor använder samma sampel. Ett spelljud sparas när det
  görs (det som spelades), och Tones brus behåller sitt frö tills en ruta i menyn ändras (`generate.js`,
  `tests/generate.e2e.test.js`).
- **Projektet:** `audio/project.json`, version 2 (`WaveProject.record`): `nextId`, `shown`, `song` (låtens fil med
  fingeravtryck, eller null) och för varje ljud id, namn,
  form, källa och redigerad fil med fingeravtryck, `tab: false` för ett ljud utan flik och `loop` för ett med loop-punkter (båda
  utelämnade annars, så ingen ny version). Version 1 läses som en lista med ett ljud och blir version 2 först
  när den sparas. En nyare version öppnas inte och skrivs inte över. Källan kopieras med `copyIn` (en gång per
  innehåll), och det redigerade ljudet skrivs som `<namn>-project.wav`, **bara när ljudet ändrats eller filen inte är som
  den var** (`fate`, `stored`, `P.check`). Namnen: ett ljud får sin egen WAV igen **bara när filen är som den sparades (eller borta)**,
  annars första lediga (`editNames`). En stängd eller ersatt fil, en export eller en fil som något annat ändrat skrivs
  alltså aldrig över; krysset lovar det. `stem()` ger bara namn som huvudprocessen tar. `project.json` skrivs
  sist. En källa som inte går att kopiera stoppar inte sparningen; statusraden säger det en gång per projekt. Ett
  ljud vars filer saknas står kvar i listan utan ljud, och det projektet säger om det sparas tillbaka oförändrat; i ett
  annat projekt utelämnas det.
  En källa som saknades när projektet öppnades (`path: null`) behåller sitt fingeravtryck i det
  projektet, så att nästa öppning säger att den saknas, men följer inte med till ett annat.
- **Låten** ligger i `song.json` och följer ljudens regel: filen skrivs över bara när den är som den sparades (eller borta),
  annars blir det `song-2.json` (`songFate`, `songName`). En låt som inte går att läsa öppnas inte men förblir projektets
  (`storedSong.song` är null), och en ny låt ersätter den bara efter ett ja (`replacesSong`). **En låt som går att öppna går
  alltid att spara:** `read` ger nya id när de nästan tagit slut, varje gräns i `read` gäller också när man ändrar, och låten
  kontrolleras innan något skrivs. Den tomma låten som alla börjar med (`blank`)
  sparas inte. Alla ordningar provas i `tests/song.e2e.test.js`; en ny väg får sin rad där.
- **Före en sparning** (`WaveProject.beforeSave`): `work.home` är projektet arbetet öppnades ur eller sparades i, och
  `work.seen` är `project.json` som den var då. Annat arbete (också när projektet i adressen inte gick att öppna) eller
  en ändrad `project.json` frågar först; en som inte går att läsa, eller är från en nyare Wave, stoppar sparningen.
- **Open project frågar först om något är osparat** (`KajibaLeave.settle`, samma ruta som när Wave lämnas). Krysset på
  ett ändrat ljud frågar i samma ruta.
- **Flikarna** (`tabs.js`) byggs aldrig om, så inget flyttar sig och fokus stannar. Alla är lika breda, och namnet
  kortas i mitten (`nameParts`). Ett tabbstopp: kryssen är för musen, Delete, Ctrl+W och mittknappen stänger. Efter ett
  musklick går tangenterna till ljudet. Har raden fokus följer det med ljudet som visas (`showTabs`), hur det än byts, så att
  Delete gäller det som har fokus. Statusraden är alltid en rad (hela texten är dess hovertext), och
  meddelanden räknar i stället för att rada upp fler än några få namn.
- **Ångra över Open project** (svitens regel): det som var öppet ligger i `work.before`, och Ctrl+Z går dit, med dess
  projekt ("Undo: back in X"), **bara så länge inget gjorts i det öppnade projektet** (`touched` sätts av det första och
  nollställs aldrig, inte heller av ångra eller spara); annars kunde ett Ctrl+Z för mycket byta ut alla ljud. Bara ett
  steg bakåt och ett framåt sparas. Gör om (`work.after`) går tillbaka tills något ändras. **Close project** (`closeOver`) pekar
  `before` på samma arbete med projektet, och `projectFirst` låter ångra gå dit före ljudets egna steg (de står kvar orörda); efter
  korsningen tas självlänken bort i `goBack`/`goForward`.
- **WAV skrivs med 32767 för positiva sampel och 32768 för negativa** (`WAV.floatToInt16`), eftersom
  Chromium läser tillbaka just så (n / 32767 och n / 32768, visat i `tests/project.e2e.test.js`):
  ett ljud som öppnas och sparas om behåller varje sampel. Byt inte till 32768 åt båda hållen; det
  är prövat och blir fel.
- **Osparat** (`WaveSounds.unsaved`): låten är inte den som senast öppnades eller sparades (Render räknas inte), något av ljuden är inte det som senast öppnades, sparades
  eller exporterades helt (`savedDoc`; ångra tillbaka räknas som sparat), eller, i ett projekt, ljud har
  lagts till eller stängts sedan det öppnades eller sparades. En export av
  bara markeringen räknas inte. Kajibas ruta frågar innan det lämnas (`KajibaLeave`, svitens regel).
- **Projektrutan (`shared/project-ui.js`) behåller alla tangenter:** varje tangentlyssnare i app.js
  börjar med `inDialog(ev)`, annars tar Space och pilarna namnfältet (ett projektnamn med mellanslag
  blev omöjligt att skriva). Filkommandona gör inget medan rutan är öppen. Undantaget är F1, som öppnar hjälpen var man än är.
  `tests/project.e2e.test.js` provar lägenas, flikarnas och filernas tangenter i rutan.
- **Två paneler, inget som fälls** (John, 2026-11-17; ett dragspel provades och valdes bort). Vänster
  (`#edit`): Cut, Silence, Fade, Seamless loop, Length, Pitch. Höger (`#tools`): Export, Filter, Echo,
  Room, Crush, Mix in file. Varje verktyg är en `<section class="tool">`; Apply och Preview sitter på
  rubrikraden (`.tool-head`).
- **Utseendet** (svitens, se Kajibas `CLAUDE.md`): grunden är `shared/base.css`, `styles.css` bara
  Waves eget. Verktygens namn har en ikon (`h2.ic-text`); knappar utan inställningar (Delete, Keep,
  Mute, Fade, Reverse, Preview, uppspelningen, zoomen) är ikoner (`ic-only`, namnet kvar som text,
  Preview har sin `aria-label`). Vågen och markeringen ritas i temats `--accent` (`--wave`,
  `--selection` med `color-mix`, som canvas tar).
- **Varje verktyg säger vad det gör, som hovertext** (John: "Vad gör 'room'? Ingen vet"): beskrivningen
  är `title` på `section.tool` (på `.menu-panel` i en meny). Inga förklarande rader i panelerna. Namn
  beskriver resultatet, inte tekniken (Reverb, Bit crush).
- **Hjälpen** (svitens regel) får rulla. En kontroll utan egen text står i testets `UNNAMED` och
  förklaras under kontrollen den hör till; en ny kontroll ska ha en etikett, inte läggas i listan.
  Varje tal i hjälpen läses ur koden, och ändras ett gränsvärde eller startvärde ändras hjälpen med
  det (testet ser inte tal). Använd inte id:t `help` i hjälpen (appens `#help`).
- **Kortkommandona** (`WAVE_KEYS`, svitens regel; Wave följer Audacity, Kajibas `docs/design.md`,
  "Kortkommandon"): koden jämför aldrig tangentsträngar själv; det som rör ljudet står i `SOUND_KEYS`
  i `app.js`, undo, redo, Space, Enter, F1 och Escape har egna lyssnare med egna fokusregler. En ny
  genväg kräver också en hanterare och, om en knapp gör samma sak, tangenten sist i knappens `title`
  och knappen i `BUTTONS` (`tests/keys.test.js`, `tests/help.test.js`). En kombination med en modifierare till
  (Ctrl+Home, Shift+Space) är en annan kombination och gör ingenting.
- **Tangenterna:** upp och ned går till början och slutet som Home och End (upp och Home som To start:
  markeringen släpps, spelar det börjar det om); med Shift markerar de dit, som Shift+Home och Shift+End
  i Audacity. Vänster och höger: åtta pixlar av vyn, med Ctrl en, med Shift markerar de. + och - (och =)
  zoomar 1,25 runt markören eller markeringens rörliga ände, mitt i vyn när den inte syns
  (`View.zoomStep`); Ctrl+0 visar allt. Ctrl+Z ångrar, Ctrl+Y och Ctrl+Shift+Z gör om.
- **Fokusreglerna:** ett sifferfält behåller Ctrl+Z och Ctrl+Y för sin egen text; sifferfält, reglage
  och rullistor behåller pilarna, Home, End, Delete, + och -. Mellanslag är play/stop överallt utom i en
  kryssruta, rullista eller menyknapp med tangentbordsfokus; en kryssruta eller rullista som klickats med
  musen släpper fokus. Ett klick i vågen tar fokus från ett fält och ger tangenterna tillbaka till ljudet.
- **Ingen panel rullar** (svitens regel): mät båda, också tomma, och att ingen rad har brutits.
- **En effekt med inställningar registreras med `effect(applyId, previewId, read)`**: `read` läser fälten
  med `field()` (säger vad som är fel och ger `null`), låter `Params` säga vad talen betyder och ger
  `{ label, fn }`. Apply och Preview delar läsningen. Svansen från eko och rumsklang läggs ovanpå det som
  följer (`FX.spliceWithTail`), så en effekt på en markering flyttar aldrig resten av ljudet.
- **Enter i ett sifferfält tillämpar verktyget**: `data-apply="<knappens id>"` på raden, verktyget eller
  menypanelen. Ett fält med fel värde får `aria-invalid`, röd kant och fokus (`field()`).
- **Det som ändrar sig får inte flytta något:** filnamnets bredd kommer från fönstret, aldrig från namnet (24ch, ned till 8ch innan
  sidhuvudet bryts; sidan har Johns yta i de vanliga storlekarna, Kajibas `main/fit.js`, `tests/panels.e2e.test.js`), `#readout` har en egen rad och varje värde
  där har plats för det längsta det kan säga från början (`room()` i `edit/controls.js`, `data-room` i CSS:en; `tests/wave.e2e.test.js`
  provar de vanliga storlekarna, `tests/helpers/sizes.js`), Play och Stop är lika breda.
- **Ett avstängt läge sätts i `updateUi`**, aldrig i en klickhanterare.
- **`updateUi` körs ofta** (uppspelning som börjar eller slutar, varje ändring), så det den skriver får
  inte ta något användaren håller på med: Length-fälten skrivs bara om när markeringens längd är en
  annan (`Len.stale`), annars ersätts en halvskriven längd ("0" på väg till "0.5"; provat i
  `tests/wave.e2e.test.js`).
- **Save pieces skriver aldrig över något:** i ett projekt i en ny numrerad mapp,
  `audio/pieces/<namn>_1` (`files.numberedFolder` på `projects.folder`); utan projekt i en vald mapp,
  som nekas om den redan har något av namnen (`WaveProject.clashes`). Högst 999 bitar (`FX.MAX_PIECES`), och
  det som gör ljudet längre (tystnad, generator, inblandning, Length, Pitch) nekas över `FX.tooLarge`
  innan något allokeras (`Len.lengthAfter`, `Len.pitchPeak`). Ett nytt verktyg som gör ljudet längre,
  också på vägen, ska ha samma spärr.
- **Ångra håller högst 512 MB ljud som bara ångra-steg använder, i alla ljud tillsammans** (`UNDO_BYTES`,
  `WaveSounds.fitUndo` med `DSP.heldBytes`, efter varje ändring). Det som var öppet före Open project släpps först,
  sedan de äldsta stegen i vilket ljud som helst (`turn`). Ett ljud har 50 steg, låten 500 (`SONG_UNDO`, minnet mätt i `sounds.js`).
- **En vy som visar hela ljudet visar hela ljudet också när det blir längre** (`View.afterChange`), så
  att ett eko som klingar ut syns.
- **WSOLA-sökningen räknas i tid, inte i sampel**: över 48 kHz tar den vart `sampleRate / 48000`:e sampel
  och skärper sedan.
- **Tid visas med `Clock.format`**, som avrundar till hela millisekunder först.
- **Export** (svitens regel) går i ett projekt till `audio/`; `files.saveAs` tar datan direkt, så
  kodningen görs före dialogen. Filen heter som ljudet (`WaveProject.exportName`), med `-edit` bara när det är källfilens namn
  (spelets kod pekar på filnamnet). `#export-what` säger vad: ljudet, markeringen eller alla (`exportAll`, utan projekt i en vald
  mapp med `writeNew`). OGG görs av FFmpeg (`kajiba.media.toOgg`); webbläsarens avkodare läser tillbaka den 144 sampel för kort i
  slutet (mätt i `tests/project.e2e.test.js`), men filens sista sida säger exakt längd.
- **Rename** skriver i en ruta i fliken (`startRename` i `tabs.js`): namnet utan ändelsen, som står kvar (`WaveProject.renamed`);
  en skriven ändelse som Wave öppnar (coin.ogg) tas bort (`typedEnding`). Krockar exportnamnet (stammen) med ett annat ljuds, också
  med en annan ändelse, får det en siffra (`WaveProject.unclashed`). En fil- eller lägestangent och mittknappen tar ett halvskrivet
  namn först (`endRename`). Inget ångra-steg, så statusraden säger det gamla namnet (`renamedText`); i ett projekt är det osparat (`mark`).
- **Kopiera och klistra in i Edit** (`state.clip`, `tools.js`): en kopia av samplen, till vilket ljud som helst (`FX.conform`).
  Paste ger `moves` som Delete och Insert, Paste as mix inga.
- **Metronomen** hörs när låten spelar i Compose, där dess knapp finns, aldrig i Sound och Mix (`metronomeOn()` i `record.js` frågar
  läget, och `setMode` skickar `live.clicks` vid varje byte), är av när Wave startar och hörs aldrig i en rendering.
- **Seconds-fältet gäller exakt** (`lenTyped`); Percent visar det bara avrundat.

## Prova

- `node --test` i `editors/wave` kör enhetstesterna och e2e-testerna; `npm test` i Kajibas rot kör allt.
- `tests/wave.e2e.test.js` startar den riktiga appen (`launch()` ur `tests/helpers/app.js`, sedan
  `page.click('#open-wave')`), laddar ett ljud med `window.AudioEditor.setDoc(...)`, trycker tangenter
  och läser `AudioEditor.state`.
- `tests/compose.e2e.test.js`, `drums.e2e.test.js`, `sound.e2e.test.js`, `sound-use.e2e.test.js`, `automation.e2e.test.js`, `mix.e2e.test.js`, `mix-use.e2e.test.js`, `pack.e2e.test.js` och `chop.e2e.test.js` (beatet i `tests/beat.js`) provar lägena med riktig mus och riktiga tangenter
  (hjälpen i `tests/compose-page.js`, `sound-page.js` och `mix-page.js`). Förinställningarna har `presets.e2e.test.js` och `presets-use.e2e.test.js` (hjälpen i `tests/preset-page.js`), i testappens egen inställningsmapp. **Det en handling lämnar till strax efter läses först efter en väntan:** ett musklick
  släpper fokus efter en timeout (`app.js`), en menys kommando körs efter en (`compose/commands.js`), och Sound och Compose visar en
  ändring med nästa bildruta. `settled()` väntar en timeout-tur och två bildrutor, `now()` bara bildrutorna. På GitHubs maskin hade
  inget av det kommit när Playwright tittade nästa gång (0 av 20 klick, `tools/ci-env.js`, 2026-12-08; här 6 av 20), och åtta
  tester var röda bara där. `spot(tangent, tick)` ger platsen
  på sidan, `window.WaveApp` läser låten (`song()`, `notes()`, `at()`). Vänta på det som ska hända, aldrig på antal
  bildrutor: Johns skärm ritar 165 i sekunden. Testappar är tysta.
- `tests/project.e2e.test.js` provar filer och projekt i appen: en egen projektmapp i temp, dialogerna
  besvarade med `answerDialogs`, filerna kollade på disk. Den andra halvan startar appen med FFmpeg
  borttagen ur PATH; FFmpeg-halvan hoppas över när FFmpeg saknas. Knapparna i File-menyn klickas
  efter att menyn öppnats (`fileMenu`).
- I e2e: klicka i vågen innan tangenterna trycks (annars har ett fält fokus och behåller dem), och inte
  på markeringens kant: ett tryck där drar kanten i stället för att sätta markören.

Historik: `docs/session-log/`, `docs/stage2-wave.md` och `docs/stage3-wave.md` i Kajibas rot.
