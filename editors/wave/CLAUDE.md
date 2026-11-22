# Wave

Ljudeditorn i Kajiba (hette Audio Editor till 2026-11-22), Johns lilla ljudredigerare för spelljud.
Vanilla JS, ingen build. Den körs bara inuti Kajiba: sidan serveras som
`kajiba://app/editors/wave/index.html` och öppnas från startsidan (ingen dubbelklickning, ingen
provserver; `tests/dev-server.js` finns inte längre). Läs rot-`CLAUDE.md` för hur appen hänger ihop.

## Filerna

Varje fil i `src/` utom `app.js` är ren: inga webbläsar-API:er, mönstret
`(function (root) { ... root.X = api; module.exports = api })(globalThis)`, så att samma fil laddas
som klassiskt skript i sidan och med `require` i node-testerna. En fil som behöver en annan tar den
från `root` först och `require` sedan (som `fx.js` tar `DSP`).

- `src/dsp.js`: signalbehandling på `Float32Array`-kanaler (klipp, reverse, fade, gain, omsampling,
  WSOLA-tidssträckning, pitch). Funktionerna ändrar aldrig sin indata, och ångra-historiken bygger på det.
- `src/fx.js`: effekter och generator (tystnad, kanaler, sömlös loop, filter, bitkross, eko, rumsklang,
  inblandning, ton, brus, svep). Kastar aldrig på dålig indata: tal kläms in, ett sampel som inte är
  ett ändligt tal räknas som tystnad i allt som har minne.
- `src/wav.js`: WAV-kodning (16 bitar) och samplingsfrekvensen ur huvudet.
- `src/mp3.js`: vad MP3-kodaren får (högst två kanaler, en frekvens en MP3 kan ha, annars 44100) och i
  vilka bitar (1152 sampel). Kodaren skickas in (`lamejs.Mp3Encoder` i sidan, en attrapp i testet).
- `src/sel.js`: markör och markering (ankare, rörlig ände, pilar, Shift+klick), `range` (markeringen
  eller hela ljudet) och `afterEdit` (platsen efter en ändring).
- `src/view.js`: vyn `{ start, spp }`: klämning, hela ljudet, zooma till en del, visa ett sampel,
  "visar allt", hjulet, + och -, panorering, rullisten, linjalens steg, pilarnas steg.
- `src/play.js`: vad Play spelar (markeringen, från markören, loop), spelhuvudet i en loop, Previews del.
- `src/params.js`: vad en effekts fält betyder (talen effekten får och texten i statusraden).
- `src/len.js`: Length-verktygets siffror. `src/clock.js`: tid som `m:ss.mmm`.
- `src/keys.js`: Waves kortkommandon (`WAVE_KEYS`) på `Keys.COMMON` ur `shared/keys.js`, och
  `BUTTONS`: knapparna vars hovertext nämner ett kortkommando.
- `shared/history.js`: ångra och gör om, delad med Cut.
- `src/app.js`: gränssnittet, vågformen på canvas, uppspelning, export. Den rör DOM:en när den laddas och
  går inte att ladda i node: **en regel här är otestad**, så regler läggs i en ren fil med test, och
  `app.js` bara anropar dem (John: "Clean code ska alltid gälla i alla projekt").
  `window.AudioEditor` finns för prov (`setDoc(chs, sr, name)` laddar en signal utan fil, `setMix`,
  `select(s, e)`, `build('wav'|'mp3')` och `buildPieces()` ger exporten utan spardialog).
- `vendor/lame.min.js`: lamejs 1.2.1 (LGPL-3.0) för MP3. Enda beroendet; exporterar inget i node.
- `index.html` laddar skripten i beroendeordning; `tests/scripts.test.js` kollar att varje fil i `src/`
  laddas och efter det den använder.

## Regler

- **Volume ligger i sidhuvudet med avsikt** (John). Det sällsynta är menyer i sidhuvudet
  (`details.menu`, en öppen åt gången: Generate, Channels, Split).
- **Två paneler, inget som fälls** (John, 2026-11-17; ett dragspel provades och valdes bort). Vänster
  (`#edit`): Cut, Silence, Fade, Seamless loop, Length, Pitch. Höger (`#tools`): Export, Filter, Echo,
  Room, Crush, Mix in file. Varje verktyg är en `<section class="tool">`; Apply och Preview sitter på
  rubrikraden (`.tool-head`).
- **Varje verktyg säger vad det gör, som hovertext** (John: "Vad gör 'room'? Ingen vet"): beskrivningen
  är `title` på `section.tool` (på `.menu-panel` i en meny), och varje knapp, fält, reglage och
  kryssruta har sin egen `title` (på `label` när fältet ligger i en). Inga förklarande rader i
  panelerna. Namn beskriver resultatet, inte tekniken (Reverb, Bit crush).
- **`help.html` förklarar varje kontroll i klartext, med exempel och hela arbetsflöden** (John,
  2026-11-17). Den öppnas med Help sist i sidhuvudet och med F1, i ett eget fönster, och får rulla.
  `tests/help.test.js` håller den i takt med appen: varje kontroll i `index.html` har en post
  `<dt data-for="id id">Namn, Namn</dt>` med namnet som på sidan, och hjälpen nämner inget id som inte
  finns. En kontroll utan egen text står i testets `UNNAMED` och förklaras under kontrollen den hör
  till; en ny kontroll ska ha en etikett, inte läggas i listan. Varje tal i hjälpen läses ur koden, och
  ändras ett gränsvärde eller startvärde ändras hjälpen med det (testet ser inte tal). `help.css` ligger
  i `shared/`; använd inte id:t `help` i hjälpen (appens `#help`).
- **Kortkommandona är en tabell** (`src/keys.js`, beslut i Kajibas `docs/design.md`, "Kortkommandon";
  Wave följer Audacity). `keydown` frågar `Keys.action(WAVE_KEYS, ev)` och jämför aldrig tangentsträngar
  själv; det som rör ljudet står i `SOUND_KEYS` i `app.js`, undo, redo, Space, Enter, F1 och Escape har
  egna lyssnare med egna fokusregler. Ett nytt kortkommando kräver en rad i tabellen, en hanterare, en
  rad i hjälpens `#keys` skriven `<kbd>Ctrl</kbd>+<kbd>Z</kbd>` och, om en knapp gör samma sak, tangenten
  sist i knappens `title` och knappen i `BUTTONS`; annars är testerna röda (`tests/keys.test.js`,
  `tests/help.test.js`). En kombination med en modifierare till (Ctrl+Home, Shift+Space) är en annan
  kombination och gör ingenting.
- **Tangenterna:** upp och ned går till början och slutet som Home och End (upp och Home som To start:
  markeringen släpps, spelar det börjar det om); med Shift markerar de dit, som Shift+Home och Shift+End
  i Audacity. Vänster och höger: åtta pixlar av vyn, med Ctrl en, med Shift markerar de. + och - (och =)
  zoomar 1,25 runt markören eller markeringens rörliga ände, mitt i vyn när den inte syns
  (`View.zoomStep`); Ctrl+0 visar allt. Ctrl+Z ångrar, Ctrl+Y och Ctrl+Shift+Z gör om.
- **Fokusreglerna:** ett sifferfält behåller Ctrl+Z och Ctrl+Y för sin egen text; sifferfält, reglage
  och rullistor behåller pilarna, Home, End, Delete, + och -. Mellanslag är play/stop överallt utom i en
  kryssruta, rullista eller menyknapp med tangentbordsfokus; en kryssruta eller rullista som klickats med
  musen släpper fokus. Ett klick i vågen tar fokus från ett fält och ger tangenterna tillbaka till ljudet.
- **Muspekaren är en pil över all text** (`body { cursor: default }`); bara sifferfält har textmarkör.
- **Ingen panel får behöva rullas** i Johns fönster (1707 × 912). Vänsterpanelen hade cirka 120 px till
  godo och högerpanelen 107 (2026-11-17). Efter en ändring i en panel: mät `scrollHeight` mot
  `clientHeight` för båda i appen (Playwright eller `tools/shot.js`), tomt och med ett filnamn på 80
  tecken, och att ingen rad har brutits. Ett nytt sällsynt verktyg blir en meny.
- **En effekt med inställningar registreras med `effect(applyId, previewId, read)`**: `read` läser fälten
  med `field()` (säger vad som är fel och ger `null`), låter `Params` säga vad talen betyder och ger
  `{ label, fn }`. Apply och Preview delar läsningen. Svansen från eko och rumsklang läggs ovanpå det som
  följer (`FX.spliceWithTail`), så en effekt på en markering flyttar aldrig resten av ljudet.
- **Enter i ett sifferfält tillämpar verktyget**: `data-apply="<knappens id>"` på raden, verktyget eller
  menypanelen. Ett fält med fel värde får `aria-invalid`, röd kant och fokus (`field()`).
- **Det som ändrar sig får inte flytta något:** filnamnet har fast bredd, `#readout` har en egen rad,
  Play och Stop är lika breda.
- **Ett avstängt läge sätts i `updateUi`**, aldrig i en klickhanterare.
- **`updateUi` körs ofta** (uppspelning som börjar eller slutar, varje ändring). Det den skriver får inte
  ta något användaren håller på med: Length-fälten skrivs bara om när markeringens längd är en annan
  (`Len.stale`), annars hade en halvskriven längd ("0" på väg till "0.5") ersatts (granskningen
  2026-11-22, visat i appen och provat i `tests/wave.e2e.test.js`).
- **Save pieces skriver aldrig över något** (`existing()` nekar), högst 999 bitar (`FX.MAX_PIECES`), och
  det som gör ljudet längre (tystnad, generator, inblandning, Length, Pitch) nekas över `FX.tooLarge`
  innan något allokeras (`Len.lengthAfter`, `Len.pitchPeak`). Ett nytt verktyg som gör ljudet längre,
  också på vägen, ska ha samma spärr.
- **Ett filbyte är ett ångra-steg** (`setDoc` lägger det gamla dokumentet i historiken).
- **Ångra håller högst 512 MB ljud som bara ångra-steg använder** (`UNDO_BYTES`, `History.fit` med
  `DSP.heldBytes`, körs i `edit` och `setDoc` när det nya ljudet är på plats).
- **En vy som visar hela ljudet visar hela ljudet också när det blir längre** (`View.afterChange`), så
  att ett eko som klingar ut syns.
- **WSOLA-sökningen räknas i tid, inte i sampel**: över 48 kHz tar den vart `sampleRate / 48000`:e sampel
  och skärper sedan (förut växte den med kvadraten på frekvensen).
- **Tid visas med `Clock.format`**, som avrundar till hela millisekunder först.
- **Spardialogen kommer före kodningen** (`pickTarget`, sedan `writeTarget`).
- **Seconds-fältet gäller exakt** (`lenTyped`); Percent visar det bara avrundat.

## Prova

- `node --test` i `editors/wave`: enhetstesterna och `tests/wave.e2e.test.js`, som startar den riktiga
  appen (`require('../../../tests/helpers/app.js')`, `launch()`, sedan `page.click('#open-wave')`),
  laddar ett ljud med `window.AudioEditor.setDoc(...)`, trycker tangenter och läser `AudioEditor.state`.
  `npm test` i Kajibas rot kör allt.
- I e2e: klicka i vågen innan tangenterna trycks (annars har ett fält fokus och behåller dem), och inte
  på markeringens kant: ett tryck där drar kanten i stället för att sätta markören.
- Skärmbilder: `node tools/shot.js` i roten. Claude in Chrome når inte appen.
- Mutationstest (`safetynet/mutate.js`) kopierar bara mappen den får, och Waves tester når
  `../../../shared` och `../../../tests/helpers`: ge den en spegel med `main/`, `launcher/`, `shared/`,
  `package.json`, `tests/helpers/` och `editors/wave/`, och kör med `NODE_PATH` mot Kajibas
  `node_modules`, så går e2e-testet också.

UI, kod och kommentarer på engelska; inga em-dashes i det som visas.
