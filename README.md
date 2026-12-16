# Zene Kereső – Android

Önálló zenekereső, lejátszó és letöltő app (`zenekereso` modul, APK: **Zene-Kereso.apk**).

- Egyszerre keres: SoundCloud, Audius, Openverse (ingyenes Creative Commons zenék), Archive.org, Jamendo
- Javaslatok gépelés közben, előzmények, szűrők (hossz, műfaj, BPM, sorrend, csak letölthető)
- Link beillesztése vagy **megosztása** más appból (SoundCloud, Audius, archive.org, közvetlen hangfájl)
- 🔥 Trend toplisták műfajonként, ✨ hasonló zenék, „több ettől az előadótól”
- Beépített lejátszó (következő/előző, tekerés, háttérben is szól), albumok és lejátszási listák egyben
- ⬇ Letöltéskezelő (párhuzamos, haladás, újrapróbálás, „mind letöltése”), 📁 offline Könyvtár kereséssel,
  rendezéssel, keveréssel
- 💾 Mentés a telefon Zene/Zene Kereső mappájába ID3 címkékkel és borítóval (ha a szerző engedi)
- Opcionális BPM- és hangnemelemzés, 🔌 kapcsolatteszt
- Natív hálózati réteg: minden kérés az app Java-részén megy át, így a SoundCloud is elérhető

Fájlként csak olyan szám menthető, amelynek letöltését a szerző engedélyezte; minden más az appon belül,
offline játszható.

A közös kód (keresés, letöltés, hálózat) a `shared/` mappában van, ezt a DJ Studio is használja.

---

# DJ Studio 2.7 – PC (Windows, Linux, macOS)

A teljes DJ Studio asztali gépen is fut (`desktop/`, Electron): ugyanaz az app, mint Androidon – 4 deck, MI-DJ (schranz-rétegzés, AI effektek, grid-ellenőrzés), Rust mag, STEM, Grid-kezelő, analizátor, SoundCloud (beépített profil + bejelentkezés), többforrású keresés, offline letöltés, felvétel, DDJ-1000 / MIDI.

| Androidon | PC-n |
|---|---|
| natív hálózati út (Java) | Electron főfolyamat (`desktop/proxy.js`) – SoundCloud, Audius, Openverse, Archive.org, Jamendo CORS nélkül |
| USB-MIDI (android.media.midi) | Web MIDI – bármely USB-s DJ-kontroller, MIDI tanítással |
| felvétel: Letöltések/DJ Studio | ugyanígy, a gép Letöltések mappájában |
| letöltött számok mentése: Zene/DJ Studio | a gép Zene mappájában |
| SoundCloud-bejelentkező ablak | külön ablak a hivatalos oldallal (e-mail + jelszó) |
| magyar hangparancs (Google) | **Whisper** a gépen futtatva – első használatkor ~240 MB modell töltődik le (Whisper small, többszálú), utána offline |
| háttérlejátszás, ébren tartás | a gép nem alszik el, amíg szól a zene; kilépés előtt rákérdez |
| érintés | egér + **görgő** minden tekerőn/csúszkán, **billentyűk**, **fájl-behúzás** a deckre |

**Billentyűk** (a kiválasztott decken): Space lejátszás · Tab deck váltás · 1–8 hot cue (Shift = törlés) · C cue · S sync · M master · Q kvantálás · L loop · , . loop ½ / 2× · ← → ugrás · ↑ ↓ tempó · Z X lassít/gyorsít · F Beat FX · K K-SYNC · G grid · A D crossfader · R felvétel · I MI · V hangparancs · B analizátor · N grid-kezelő · Ctrl+O fájlok · F11 teljes képernyő · Esc vissza.

**Letöltés:** a GitHub Releases oldalon `DJStudio-2.7.0-win-x64.exe` (telepítő), `DJStudio-2.7.0-portable.exe` (telepítés nélkül), `DJStudio-2.7.0-linux-x86_64.AppImage`, `DJStudio-2.7.0-mac-arm64.dmg` / `-mac-x64.dmg`. A fájlok nincsenek digitálisan aláírva: Windowson „További információ → Futtatás mindenképp”, macOS-en jobb klikk → Megnyitás.

**Fejlesztés:** `cd desktop && npm ci && npm start` (előtte `sh rust/build.sh`). Teszt: `npm test` (hálózati réteg), `npm run smoke` (valódi Electron indítás), `node test/e2e.electron.js` (teljes felhasználói folyamat).

---

# DJ Studio 2.7 – Android

Érintőképernyős DJ alkalmazás telefonra és tabletre: 4 deck, jog wheel, SYNC, hot cue, loop,
19 Beat FX, 6 Color FX, Master Tempo, beatgrid szerkesztő, SoundCloud-keresés, saját zenék,
felvétel és Pioneer DDJ-1000 támogatás (USB-OTG kábellel).

## 🦀 Rust mag (`rust/djcore`)

A számítási mag Rustban van megírva, és WebAssembly-ként fut az appon belül, háttérszálon (Web Worker):

- **Zeneelemzés:** hullámforma, BPM + biztosság + tempógörbe, kickre igazított és ütem-elejére állított beatgrid, hangnem/Camelot, energia, szerkezet, MIX IN/OUT, LUFS/LRA
- **Sávbontás (STEM) elemzése**
- Elemzés közben a felület nem akad meg; a mérések szerint kb. 1,6× gyorsabb a korábbi JavaScript-kódnál, a LUFS-mérés pedig pontosabb (független referenciával egyeztetve)
- **Gyors schranz / hard techno tempója:** ha minden második ütés hangsúlyos, a hagyományos tempókereső a felét (pl. 80 BPM-et) adhatja; a mag a kick (45–150 Hz) ütésközeit is megméri, és ilyenkor a valódi tempót (160 BPM) választja
- Ha a WebAssembly nem érhető el a készüléken, az app automatikusan a JavaScript-változatra vált (Beállítások → Eszköz sorban látszik: „Mag: Rust/WASM” vagy „Mag: JavaScript”)
- Fordítás: `sh rust/build.sh` (teszt + `wasm32-unknown-unknown` build → `app/src/main/assets/www/core/djcore.wasm`); a GitHub Actions ezt minden buildnél lefuttatja
- A kezelőfelület, a valós idejű hangmotor (Web Audio) és az Android-héj (Java) nem Rust

## ☁️ Saját SoundCloud (☰ Zenék → 👤 Profil)

- **🔐 Bejelentkezés a SoundCloudba** (a hivatalos bejelentkező oldal nyílik meg az appban): utána a **privát kedvelések, privát számok, privát listák és a hírfolyam** is elérhetők. E-mail + jelszóval lépj be – a Google-gombos belépést a Google beágyazott oldalon nem engedi (Google-fiókhoz a SoundCloud beállításaiban jelszót is megadhatsz).
- **Alapértelmezett profil beépítve: V1kt0r (soundcloud.com/myscript)** – a ♥ Kedveltek és a 👤 Profil azonnal ezt tölti be, keresés nélkül.
- Más nyilvános profil is megnyitható (név, felhasználónév vagy link); a „↩ Vissza a saját profilomra” gomb visszaállít.
- Profilonként: ♥ Kedveltek · 🎵 Saját számok · 📃 Lejátszási listák · ⭐ Kedvelt listák · 🔁 Repostok · 📰 Hírfolyam

## 🏭 Schranz / Kobosil keverés – paraméterek

🤖 MI → Keverési stílus: **Schranz / Kobosil** → Átmenet-technika: **Hosszú rétegzés** (alap) vagy **Vegyes**.

A schranz és a hardgroove számok loopokra épülnek, hosszú, keverésre írt intróval és outróval, ezért a profi DJ-k (Chris Liebing „wall of sound”-ja, Ornella 3 CDJ + Xone:96 setupja, Fernanda Martins 146–158 BPM-es setjei, Nikolina „schroove”-ja) hosszan rétegzik őket, és **egyszerre csak egy basszus szól**. Az alapbeállítás ezt követi:

| | Érték |
|---|---|
| BPM | 145–158 (az ajánló ezt részesíti előnyben); a set tempója egyenletes, nincs tempócsúsztatás |
| Számválasztás | energia azonos vagy lassan emelkedő (+0,3 lépés), a hangnem kevésbé számít (ütős zene) |
| Keverés indul | a kimenő szám outrójánál, 8 ütemes frázishatáron |
| Bejövő szám | az első DROP-ja a keverés végére esik |
| **Hosszú rétegzés** | **32 ütem** – 145 BPM: 53 mp · 150 BPM: 51 mp · 155 BPM: 50 mp |

Hosszú rétegzés lépései (ütemben, 32 ütemes keverésnél):

| Ütem | Bejövő (B) | Kimenő (A) |
|---|---|---|
| 0–8 | crossfader középre úszik; LOW kill, MID −30% | teljes |
| 4–16 | MID −30% → 0 | HI 0 → −20% |
| **16** | **LOW be** (egy lépésben, ütemre) | **LOW kill** |
| 16–28 | teljes | ütős rétegként marad: HPF 30 → 250 Hz, MID 0 → −30% |
| 28–32 | teljes | crossfaderrel ki, HPF 250 → 800 Hz |

**Vegyes** mód: főleg rétegzés, minden 3–4. váltás egy rövid, kemény technika (feszültség és feloldás):

| Technika | Hossz | 150 BPM | Lényeg |
|---|---|---|---|
| Basszusvágás | 8 ütem | 13 mp | felénél basszuscsere; kimenő HPF 30 Hz → 1,8 kHz; az utolsó 2 ütésen ECHO ½, majd vágás |
| Loop-roll | 8 ütem | 13 mp | kimenő loop 4 → 2 → 1 → ½ → ¼ ütés, HPF 30 Hz → 2,5 kHz; vágás a dropra |
| Echo-kidobás | 4 ütem | 6 mp | felénél basszuscsere; ECHO ¾ ütés, a kimenő száraz jele elnémul, csak a visszhang szól |
| Szűrő-slam | 16 ütem | 26 mp | bejövő 1,5 kHz HPF-fel (csak cinek) → nyit 300 Hz-ig → ¾-nél szűrő ki + basszuscsere; kimenő LPF → 500 Hz + REVERB |

Az „Átmenet hossza” gombok (4/8/16/32/64 **ütem**) felülírják a stílus alaphosszát. Hangparancs: „schranz stílus”, „rétegzés”, „vegyes”, „basszusvágás”, „loop roll”, „echo kidobás”, „szűrő slam”.

## ⏱ Mikor vált számot az MI (mint egy profi set)

Nem várja meg a szám végét: kb. **2:45** után (Schranz / Kobosil; Svetec 2:30, klasszikus 3:30), **az első drop után**, a következő **természetes kijáratnál** – break, groove-szakasz vagy outro – frázisvonalon kezdi a keverést. Ha a szám nem ad ilyen pontot, a megadott játékidő után a következő frázison. Beállítás: 🤖 MI → **Számonkénti játékidő**: Stílus szerint / 2 perc / 2:45 / 4 perc / Végéig.

## 🎛 AI effektek a számok közben

🤖 MI → **AI effektek**: Ki / Mérsékelt / Sok. A szám szerkezetéből egy ütemmel előre tervez, és a hangmotor saját órájára időzít, így ütésre pontos akkor is, ha a felület épp terhelt.

| Hol | Mit csinál | Mérsékelt | Sok |
|---|---|---|---|
| Drop előtt | **Felhúzás**: HPF emelkedik, a dropra nyit | 2 ütem, 10 → 350 Hz | 4 ütem, 10 → 600 Hz |
| Drop előtt | **Kiállás**: basszus ki az utolsó 2 ütésre, a drop 1-esére vissza | ✓ | ✓ |
| Breakbe lépéskor | **Echo kidobás**: ECHO ¾ ütés az utolsó ütésen, a farok a breakbe cseng | ✓ | ✓ |
| Hosszú drop / groove | **Kiállás** frázisvégen (basszus ki 1–2 ütésre) | 16 ütemenként, 1 ütés | 8 ütemenként, 2 ütés, felváltva **echo dobással** (½ ütés) |

Keverés közben és az utolsó 8 ütemben a keverés előtt nem effektez; ha te kapcsolsz be effektet vagy kilövöd a basszust, nem nyúl bele; ha tekersz vagy megállítasz, azonnal mindent visszaállít.

### Amit a DJ-iskolák tanítanak – és az MI így követi

| Szabály (forrás: DJ-oktató anyagok) | Az MI-ben |
|---|---|
| A bejövő szám LOW-ja le, mielőtt a fader fel megy; sosem szól két basszus | ✓ minden technikánál |
| Basszuscsere egy határozott mozdulat (1–2 ütés), frázishatáron | ✓ egy lépésben, ütemvonalon |
| Lassú EQ-keverés: előbb a magasak cserélnek, aztán a basszus | ✓ rétegzésnél: bejövő HI −50% → 0 (0–8. ütem), kimenő HI 0 → −40% (4–16.), basszus a 16.-on |
| A kimenő szám breakdownja az átkeverés ablaka | ✓ a keverés a következő breaknél / groove-nál / outrónál indul |
| HPF a kimenőn az utolsó 8–16 ütemben, a bejövő dropjára elengedve | ✓ |
| Build: loop felezés + HPF emelés, kilépés a drop egyesén | ✓ loop-roll, felhúzás |
| Echo: ½–1 ütés, 60–80% szint; breakdownba hosszabb, buildbe rövidebb | ✓ breakbe ½ / ¾ / 1 ütés a break hosszától függően, 65% |
| Reverb kis mennyiségben, a breakdownban | ✓ csak „Sok” módban, néha az echo helyett |
| Az effektet előre beállítani, és ütésre bekapcsolni | ✓ a hangmotor órájára ütemezve |
| Egyszerre egy effekt; ritkán, mert a kontraszt adja a hatást | ✓ szabad effekt csak hosszú szakaszban, 16 ütemes vonalon, legalább 32 ütem szünettel (Sok: 16) |
| Techno: az echo out megöli a lendületet, óvatosan | ✓ echo-kidobás átmenetként csak ritkán (Vegyes módban 14 váltásból 1) |

## ⚙ Akadásmentesség

- **Hang-puffer** (Beállítások): *Stabil* (alap) – nagyobb hangpuffer, nincs kiesés telefonon letöltés, elemzés és animáció közben; *Alacsony késleltetés* – scratch-hez. Újraindítás után lép életbe.
- Az elemzés a Rust magban, háttérszálon fut; a csúcs-/clip-mérés kis szeletekben, hogy a felület ne akadjon meg.
- Az AI effektek és a keverési görbék a hangmotor időzítésére vannak ütemezve, nem a felület időzítőjére.

## 📐 Grid-kezelő (📐 gomb a felső sávban)

Külön képernyő az összes elemzett szám gridjéhez, két automatikus listával:

- **Alap elemzés** – az automatikusan elemzett, érintetlen számok
- **Utólag elemzett / javított** – amit az AI ellenőrzött (✓) vagy kijavított, amit kézzel szerkesztettél, vagy újraelemeztél
- Minden sorban színes jelvény mutatja a mért pontosságot (a dobok átlagos eltérése a gridtől ms-ban), mellette a ritmus szórása és a tempócsúszás
- Szűrés cím szerint; sorrend: legújabb / legpontatlanabb elöl / cím
- A sorra vagy az A/B gombra koppintva a szám betölt a deckre, és megnyílik a szerkesztő; „↺ Alap” visszaállítja az eredeti elemzést
- Felül a deckeken lévő számok: **🤖 AI ellenőrzés** és **✎ Szerkesztés** gomb
- A javított grid elmentődik, és a szám következő betöltésekor automatikusan visszajön

### 🤖 Az AI-keverő futás közbeni grid-ellenőrzése

- Minden számot, amihez az Automix hozzányúl, **megmér a dobok alapján**: átlagos eltérés, szórás (ritmuspontosság), tempócsúszás a teljes számon
- Ha a grid el van tolva, vagy a BPM nem pontos (a kickek egyenletesen elcsúsznak), **kijavítja a kezdőpontot és a BPM-et** 0,001 pontossággal, még a keverés előtt. Kézzel szerkesztett vagy 🔒 zárolt gridet nem ír felül.
- A BPM-et csak akkor módosítja, ha a csúszás a szám mindkét felében egyformán megvan – egy későn játszott szakasz miatt nem.
- **Keverés közben** másodpercenként kétszer megméri mindkét szám kickjeit a lejátszófej körül, és a szinkront **kickre illeszti** (nem csak gridre) – így ott is pontos, ahol egy szám helyben eltér a saját gridjétől.
- Az állapot a 🤖 MI panel „Grid-ellenőrzés” sorában látszik; a bizonytalan ritmusú számokat az ajánló hátrébb sorolja.
- Hangparancs: „grid ellenőrzés”, „grid kezelő”.

## 📐 PRO beatgrid-szerkesztő (deck → GRID)

- Nagyított 3 sávos hullámforma ütem-, ütés- és frázisvonalakkal; **húzással tolható a grid** (vagy a lejátszófej), 0,5–16 ütemes nagyítás
- **Ütés-összerakó:** az összes kick egymásra rajzolva + mért eltérés ms-ban („✓ pontos” / „korai” / „késik”)
- **⚡ Auto-javítás:** az egész számon megméri a kickeket, és eltolást **és** tempócsúszást is javít
- **A/B pont → BPM** (két kick közötti ütésszámból), pontos BPM beírás, lépések 0,001 BPM-ig és 1 ms-ig, ÷2 ×2 ×1,5 ×⅔, kerekítés, TAP
- „Ütés ide” / „1. ütem ide”, **metronóm** a gridre (nem kerül a felvételbe), **visszavonás**, **zárolás**, eredeti visszaállítása

## 📊 Zene-analizátor (📊 gomb)

- **BPM** 70–200 között (hard techno is), biztossági százalékkal
- **Beatgrid az ütem első ütésére** (downbeat) igazítva → a mixek frázisra esnek
- **Hangnem + Camelot** spektrális csúcskereséssel, Krumhansl + Temperley profilokkal, biztossággal és második legvalószínűbb hangnemmel
- **Energia 1–10** (hangosság, kick-sűrűség, fényesség, tempó)
- **Szerkezet:** INTRO / BUILD / DROP / GROOVE / BREAK / OUTRO, színes sáv a deck áttekintő hullámformáján is
- **MI hot cue-k** automatikusan: 1 intro · 2 első drop · 3 break · 4 outro (ha nincs mentett cue)
- **MIX IN / MIX OUT** pontok – az Automix ezekre és a 16/32 ütemes frázisokra időzít
- **Mastering:** integrált hangerő (LUFS, EBU R128 kapuzással), hangerő-tartomány (LRA), csúcs (dBFS), dinamika (PLR), clip-számláló, sztereó szélesség és korreláció, mély/közép/magas arány
- **Tempógörbe:** helyi BPM az egész számon – megmutatja, ha a tempó ingadozik (élő/analóg felvétel)
- **Élő spektrogram** és **Camelot-kerék** (a deckek hangneme + a harmonikusan illő hangnemek zölddel)
- **Élő mérők:** 1/6 oktávos spektrum csúcstartással, hangerő (dBFS), L/R fázis-korreláció, a két deck ütemfázis-eltérése ms-ban

## 🤖 MI-funkciók (minden a telefonon fut, nem kell fiók vagy internet)

| Funkció | Mit csinál |
|---|---|
| **Keverési stílusok** | **Svetec (hard techno):** gyors, 16 ütemes keverés; a bejövő szám DROP-ja pont a keverés végére esik, kemény basszusvágás ütemre, a kimenő szám felüláteresztő szűrővel felhúzva és ECHO-val kivezetve, utána a tempó felfelé tolva, energiaemelő számválasztás. **Kobosil (ipari techno):** feszes, gyors átkeverés négy váltakozó technikával (lásd a „Kobosil-stílusú keverés” táblázatot). **Klasszikus:** simított crossfade. *(A két DJ ismert keverési technikáját utánzó stílusbeállítások – nem az ő felvételeik.)* |
| **Automix** (🤖 MI gomb) | Magától választja a következő számot, betölti a másik deckre, ütemre szinkronizálja, és 8/16/32/64 ütem alatt átúsztat, basszuscserével (EQ), mint egy DJ. „Átúsztatás most” gombbal bármikor indítható. Ha te töltesz be valamit a másik deckre, azt használja. |
| **Számajánló** | Hangnem (Camelot), BPM és energia alapján pontozza a listád számait, és megmondja, miért illik (✓ hangnem 8A→9A · BPM 124→126 · energia ↑). A már lejátszottakat hátrébb sorolja. Tipp: ☰ Zenék → ⚡ Lista elemzése a pontosabb ajánláshoz. |
| **STEM / sávbontás** (deck → STEM fül) | VOKÁL, DOB, BASSZUS, DALLAM külön ki-be kapcsolható; ACAPELLA és INSTR. (karaoke) gomb. Számonként egyszer kiszámolja (néhány mp – fél perc), utána késleltetés nélkül szól. Ez telefonon futó jelfeldolgozás, nem felhős neurális háló: a dob és a basszus jól leválik, az ének közepes minőségben. |
| **Hangvezérlés** (🎤 gomb) | Magyar parancsok: „B deck indul”, „A stop”, „sync B”, „automix be”, „keverj át 32 ütem”, „ének ki”, „dob vissza”, „acapella”, „loop 8”, „echo be”, „felvétel indul”, „hangosabb”, „mi illik ide?”, „következőt töltsd be”. Első használatkor mikrofon-engedélyt kér; a telefon (Google) hangfelismerőjét használja. |

## Újdonságok a 2.7-ben – teljes Android-kompatibilitás

| Terület | 2.7 |
|---|---|
| Android-verziók | **Android 5.0 (API 21) – Android 16 (API 36)**, egyetlen univerzális APK (minden CPU-ra) |
| Vissza gomb / gesztus | Android 13+ „prediktív vissza” (OnBackInvokedCallback), régebbin a klasszikus gomb |
| Teljes képernyő | Új WindowInsetsController (Android 11+), régi rendszereken az immersive mód |
| Notch / kameralyuk | A gombok nem csúsznak a kivágás alá (Android 9+) |
| Tablet, összehajtható, Chromebook, DeX | Átméretezhető ablak, osztott képernyő; álló módban is használható (Android 16 nagy kijelzőn nem engedi a fekvő zárolást) – a mix nem indul újra elforgatáskor/átméretezéskor |
| Háttérben futás | Ha szól egy deck vagy felvétel megy, a mix a kikapcsolt képernyővel / másik appra váltva is folytatódik (értesítéssel) |
| Fejhallgató kihúzása | Figyelmeztetés, ha a hang hirtelen a hangszóróra kerül |
| Hang | A készülék saját mintavételi frekvenciáját használja (44,1 / 48 kHz) → kisebb késleltetés, kevesebb recsegés |
| Felvétel | WebM/Opus, ha nincs: OGG vagy M4A. Android 10+: *Letöltések/DJ Studio*; Android 5–9: szintén a Letöltésekbe (engedélykéréssel) |
| MIDI | USB-MIDI Android 6.0+-tól, újra-csatlakoztatás kezelése; régebbi rendszeren érthető üzenet |
| Régi WebView | Pótló kódok (polyfill) régi Android System WebView-hoz; ha túl régi, az app megmondja, mit kell frissíteni |
| Stabilitás | Ha a WebView-motor összeomlik (pl. kevés memória), az app újraépíti, nem lép ki |
| Ikon | Adaptív és tematikus (Android 13+) ikon, éles ikon minden képsűrűségen |
## Zenekereső és letöltő (3.0)

- **Natív hálózat:** minden kérés az app Java-rétegén megy át (asztali böngészőként), így a SoundCloud
  és a többi szolgáltatás akkor is elérhető, ha a telefonos WebView-t letiltanák. ⚙ → 🔌 Kapcsolat teszt.
- **Egyszerre több forrásban keres:** SoundCloud, Audius, Openverse (Creative Commons zenék a Jamendóról,
  ccMixterről, Freesoundról – kulcs nélkül, ingyen letölthető), Archive.org, Jamendo (ez utóbbihoz ingyenes
  client ID kell: devportal.jamendo.com → ⚙ Beállítások). A források a kereső alatti gombokkal kapcsolhatók.
- **Javaslatok és előzmények** gépelés közben.
- **Szűrők:** hossz (szám / mix), műfaj, BPM-tartomány, sorrend (relevancia / népszerű / legújabb), csak letölthető.
- **Link beillesztése** (📋 vagy a keresőbe): SoundCloud szám / lejátszási lista / profil, Audius, archive.org, közvetlen hangfájl.
- **🔥 Trend:** heti / havi / éves toplisták műfajonként (Audius + SoundCloud).
- **🎯 Illő:** a kiválasztott deck számához illő tempójú és hangnemű ajánlások, „illő” rendezéssel.
- **▶ Előhallgatás** a lista sorából, deck betöltése nélkül.
- **⬇ Letöltéskezelő:** párhuzamos sor, százalékos haladás, megszakítás, újrapróbálás, „⬇ Mind” az egész listára.
  Letöltés után automatikus BPM- és hangnemelemzés.
- **Offline könyvtár** (⬇ Letöltve fül): a letöltött számok internet nélkül, azonnal betölthetők.
  Opcionálisan minden deckre betöltött szám automatikusan elmenthető.
- **💾 Mentés a telefonra** (Zene/DJ Studio mappa) ID3-címkékkel: cím, előadó, műfaj, BPM, hangnem (TKEY),
  Camelot és borító – Rekordbox/Serato is felismeri. A fájlnévbe is beírható a BPM és a hangnem.

**Jogi megjegyzés:** fájlként csak olyan szám menthető, amelynek a letöltését a szerző engedélyezte
(Audius „downloadable”, SoundCloud letöltés gomb, Openverse/Creative Commons, Jamendo, Archive.org, saját link). Minden más szám
csak az appon belül, offline gyorsítótárként érhető el – ugyanúgy, mint a streamingszolgáltatásoknál.

## APK készítése GitHubon (nem kell semmit telepíteni)

1. Regisztrálj ingyen a https://github.com oldalon, és jelentkezz be.
2. Jobb fent **+ → New repository** → név: `djstudio` → **Create repository**.
3. A megjelenő oldalon kattints az **uploading an existing file** linkre.
4. Csomagold ki a ZIP-et, és húzd be a böngészőbe **a mappa teljes tartalmát**
   (`app`, `.github`, `build.gradle`, `settings.gradle` … mindent). → **Commit changes**.
   - Ha a `.github` mappa nem látszik (rejtett), lásd lent az „Ha nincs Actions” részt.
5. Kattints fent az **Actions** fülre. A „DJ Studio APK” már fut (kb. 4–6 perc).
6. Ha zöld pipa lett, kattints rá, és lent az **Artifacts** résznél töltsd le a
   **DJStudio-2.7-APK** fájlt. Ebben van a `DJStudio-2.7.apk`.
   **Zene-Kereso-APK** (vagy **DJStudio-APK**) fájlt,
   vagy a **Releases** résznél közvetlenül a `Zene-Kereso.apk`-t.

**Ha nincs Actions:** Actions fül → **set up a workflow yourself** → másold be a
`.github/workflows/build.yml` tartalmát → **Commit changes**.

## Telepítés a telefonra

1. Másold az APK-t a telefonra (vagy töltsd le közvetlenül a telefonon).
2. Nyisd meg → engedélyezd az **Ismeretlen forrásból származó alkalmazások** telepítését.
3. Telepítés → megnyitás. A Play Protect figyelmeztethet (nem a Play Áruházból jön) → „Telepítés mindenképp”.
4. Android 13+: az első lejátszáskor engedélyezd az **értesítéseket** – így látszik, hogy a mix a háttérben is szól.
5. Ha a telepítés „ütközés” hibával leáll, előbb töröld a régi (2.0) verziót – minden GitHub-build saját aláíró kulcsot kap.
6. Ha az app azt írja, hogy a WebView túl régi: Play Áruház → **Android System WebView** és **Chrome** frissítése.

## Android Studióval

File → Open → ez a mappa → Build → Build APK(s).
