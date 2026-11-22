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

- **Volume ligger i sidhuvudet med avsikt** (John). Det sällsynta är menyer i sidhuvudet
  (`details.menu`, en öppen åt gången: Generate, Channels, Split), som i Image Editor.
- **Två paneler, inget som fälls** (John, 2026-11-17: "fler paneler så man kan ha vanliga och ofta
  använda funktioner nära till hands utan onödiga klick"; ett dragspel provades och valdes bort samma
  dag). Vänster (`#edit`): Cut, Silence, Fade, Seamless loop, Length, Pitch. Höger (`#tools`): Export,
  Filter, Echo, Room, Crush, Mix in file. Varje verktyg är en `<section class="tool">`; Apply och
  Preview sitter på rubrikraden (`.tool-head`) för att spara höjd.
- **Varje verktyg säger vad det gör, som hovertext** (John: "Vad gör 'room'? Ingen vet", och sedan
  "Hade hellre sett den beskrivande texten som hover-text"): verktygets beskrivning är `title` på dess
  `section.tool` (på `.menu-panel` i en meny), och varje knapp, fält, reglage och kryssruta har sin
  egen `title` (på `label` när fältet ligger i en). Inga förklarande rader i panelerna. Namn beskriver resultatet, inte tekniken
  (Reverb, Bit crush). Fråga för varje ny kontroll: förstår någon som aldrig sett effekten vad som
  händer innan han trycker?
- **`help.html` förklarar varje kontroll i klartext, med exempel och hela arbetsflöden** (John,
  2026-11-17; planen i `C:\CKG\docs\editor-help-plan.md`, förlagan är Video Editors). Den öppnas med
  Help-länken sist i sidhuvudet och med F1, i ny flik, och får rulla. `tests/help.test.js` håller den i
  takt med appen: varje knapp, fält, reglage, rullista och kryssruta i `index.html` ska ha en post
  `<dt data-for="id id">Namn, Namn</dt>` med namnet som det står på sidan, och hjälpen får inte nämna
  ett id som inte finns. **En ny kontroll kräver alltså en post i hjälpen**, annars är `npm test` rött.
  En kontroll utan egen text på sidan (fältet bredvid Volume-reglaget, reglagen i Length och Pitch,
  MP3-listan, fälten efter filtrets kryssrutor) står i testets lista `UNNAMED` och förklaras i posten
  för kontrollen den hör till; en ny kontroll ska ha en etikett, inte läggas i listan. Varje påstående
  och varje tal i hjälpen ska läsas ur koden, inte antas, och ändras ett gränsvärde eller ett
  startvärde ska hjälpen ändras med det (testet ser inte tal). `help.css` är Video Editors och tar
  tillbaka `html`, `body` och `main` från `styles.css`; använd inte id:t `help` där (appens `#help`).
- **Muspekaren är en pil över all text** (`body { cursor: default }`); bara sifferfält har textmarkör.
- **Ingen panel får behöva rullas** i Johns fönster (1707 × 912). Vänsterpanelen har cirka 120 px till
  godo och högerpanelen 107 (mätt med sidan 791 px hög). Efter varje ändring i en panel: mät
  `scrollHeight` mot `clientHeight` för båda, tomt och med ett filnamn på 80 tecken, och att ingen rad
  har brutits (se `T.fit()` i sessionsloggen 2026-11-17). Ett nytt sällsynt verktyg blir en meny.
- **En effekt med inställningar registreras med `effect(applyId, previewId, read)`** i `app.js`: `read`
  läser fälten med `field()` (säger vad som är fel och ger `null`) och ger `{ label, fn }`. Apply och
  Preview delar då samma läsning. Svansen från eko och rumsklang läggs ovanpå det som följer
  (`FX.spliceWithTail`), så en effekt på en markering flyttar aldrig resten av ljudet.
- **Enter i ett sifferfält tillämpar verktyget**: `data-apply="<knappens id>"` på raden, verktyget eller
  menypanelen. Ett fält med fel värde får `aria-invalid`, röd kant och fokus (`field()`).
- **Det som ändrar sig får inte flytta något:** filnamnet har fast bredd, avläsningen (`#readout`) har
  en egen rad under transportknapparna, Play och Stop är lika breda.
- **Ett avstängt läge sätts i `updateUi`**, aldrig i en klickhanterare: Mix in kräver en vald fil, Save
  pieces kräver bitar som hittats i det ljud som är öppet nu (`pieces()` jämför dokumentet), kanalknapparna
  följer antalet kanaler.
- **Save pieces skriver aldrig över något** (`existing()` kollar mappen först och nekar), högst 999
  bitar (`FX.MAX_PIECES`), och det som gör ljudet längre (tystnad, generator, inblandning) nekas över
  `FX.tooLarge` innan något allokeras.
- **Ett filbyte är ett ångra-steg** (`setDoc` lägger det gamla dokumentet i historiken).
- **Ångra håller högst 512 MB ljud som bara ångra-steg använder** (`UNDO_BYTES`): `History.fit`
  med `DSP.heldBytes` körs i `edit` och `setDoc` när det nya ljudet är på plats. `history.js` är
  samma fil som i Video Editor; `tests/history.test.js` jämför dem.
- **Length och Pitch nekas också över `FX.tooLarge`** (`Len.lengthAfter`, `Len.pitchPeak`: Pitch
  sträcker först med tonhöjdens kvot). Ett nytt verktyg som gör ljudet längre, också på vägen,
  ska ha samma spärr (granskningen 2026-11-22).
- **WSOLA-sökningen räknas i tid, inte i sampel**: över 48 kHz tar den vart `sampleRate / 48000`:e
  sampel och skärper sedan. Förut växte den med kvadraten på frekvensen (en sekund i 768 kHz tog
  7 s, nu 46 ms).
- **Tid visas med `Clock.format`** (`src/clock.js`), som avrundar till hela millisekunder först.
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
