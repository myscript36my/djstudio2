# DJ Studio 2.7 – Android

Érintőképernyős DJ alkalmazás telefonra és tabletre: 4 deck, jog wheel, SYNC, hot cue, loop,
19 Beat FX, 6 Color FX, Master Tempo, beatgrid szerkesztő, SoundCloud-keresés, saját zenék,
felvétel és Pioneer DDJ-1000 támogatás (USB-OTG kábellel).

## 🦀 Rust mag (`rust/djcore`)

A számítási mag Rustban van megírva, és WebAssembly-ként fut az appon belül, háttérszálon (Web Worker):

- **Zeneelemzés:** hullámforma, BPM + biztosság + tempógörbe, kickre igazított és ütem-elejére állított beatgrid, hangnem/Camelot, energia, szerkezet, MIX IN/OUT, LUFS/LRA
- **Sávbontás (STEM) elemzése**
- Elemzés közben a felület nem akad meg; a mérések szerint kb. 1,6× gyorsabb a korábbi JavaScript-kódnál, a LUFS-mérés pedig pontosabb (független referenciával egyeztetve)
- Ha a WebAssembly nem érhető el a készüléken, az app automatikusan a JavaScript-változatra vált (Beállítások → Eszköz sorban látszik: „Mag: Rust/WASM” vagy „Mag: JavaScript”)
- Fordítás: `sh rust/build.sh` (teszt + `wasm32-unknown-unknown` build → `app/src/main/assets/www/core/djcore.wasm`); a GitHub Actions ezt minden buildnél lefuttatja
- A kezelőfelület, a valós idejű hangmotor (Web Audio) és az Android-héj (Java) nem Rust

## ☁️ Saját SoundCloud (☰ Zenék → 👤 Profil)

- **🔐 Bejelentkezés a SoundCloudba** (a hivatalos bejelentkező oldal nyílik meg az appban): utána a **privát kedvelések, privát számok, privát listák és a hírfolyam** is elérhetők. E-mail + jelszóval lépj be – a Google-gombos belépést a Google beágyazott oldalon nem engedi (Google-fiókhoz a SoundCloud beállításaiban jelszót is megadhatsz).
- **Alapértelmezett profil beépítve: V1kt0r (soundcloud.com/myscript)** – a ♥ Kedveltek és a 👤 Profil azonnal ezt tölti be, keresés nélkül.
- Más nyilvános profil is megnyitható (név, felhasználónév vagy link); a „↩ Vissza a saját profilomra” gomb visszaállít.
- Profilonként: ♥ Kedveltek · 🎵 Saját számok · 📃 Lejátszási listák · ⭐ Kedvelt listák · 🔁 Repostok · 📰 Hírfolyam

## 🏭 Kobosil-stílusú keverés – pontos paraméterek

🤖 MI → Keverési stílus: **Kobosil (ipari techno)** → Kobosil-technika: Váltakozó vagy egy fix technika. Az értékek a stílus ismert jegyei (gyors, kemény, ipari techno; rövid átmenetek; a két basszus sosem szól együtt) alapján készült beállítások, nem Kobosil saját presetjei.

**Alapok:** 138–150 BPM (az ajánló ezt a sávot részesíti előnyben, energia azonos vagy +1) · a bejövő szám DROP-ja a keverés végére esik · a keverés 16 ütemes frázishatáron indul · a bejövő szám 1 ütemen belül teljes hangerőn, LOW kill-lel · basszuscsere mindig egy lépésben, ütemre · keverés után a tempó 32 ütem alatt visszaáll a szám saját tempójára.

| Technika | Hossz | 140 / 145 / 150 BPM | Lépések (ütemben) |
|---|---|---|---|
| **Basszusvágás** | 16 ütem | 6,9 / 6,6 / 6,4 mp | 0: bejövő be, LOW kill, MID −25%→0 · **8: basszuscsere** · 8–15: kimenőn HPF 30 Hz → 1,8 kHz · 14: ECHO ½ ütem, szint 55% · 15: kimenő MID+HI kill · 15,75: vágás |
| **Loop-roll** | 16 ütem | 6,9 / 6,6 / 6,4 mp | 0: kimenőn 4 ütemes loop · **8: loop 2 + basszuscsere** · 12: loop 1 · 14: ½ · 15: ¼ · 8–16: HPF 30 Hz → 2,5 kHz · 15,75: vágás a dropra |
| **Echo-kidobás** | 8 ütem | 3,4 / 3,3 / 3,2 mp | 0: bejövő be, LOW kill · **4: basszuscsere** · 5: kimenőn ECHO ¾ ütem, szint 70% · 6: kimenő LOW+MID+HI kill (csak a visszhang szól) · 7,75: vágás |
| **Szűrő-slam** | 32 ütem | 13,7 / 13,2 / 12,8 mp | 0–16: bejövő 1,5 kHz HPF-fel (csak cinek) · 16–24: HPF 1,5 kHz → 300 Hz · **24: HPF ki + basszuscsere** · 24–32: kimenőn LPF 22 kHz → 500 Hz · 28: REVERB 50% · 29–32: crossfader át |

Hangparancs: „Kobosil stílus”, „basszusvágás”, „loop roll”, „echo kidobás”, „szűrő slam” (+ „most” az azonnali indításhoz).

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
