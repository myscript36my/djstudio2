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

# DJ Studio 3.0 – Android

Érintőképernyős DJ alkalmazás telefonra és tabletre: 4 deck, jog wheel, SYNC, hot cue, loop,
19 Beat FX, 6 Color FX, Master Tempo, beatgrid szerkesztő, SoundCloud-keresés, saját zenék,
felvétel és Pioneer DDJ-1000 támogatás (USB-OTG kábellel).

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
   **Zene-Kereso-APK** (vagy **DJStudio-APK**) fájlt,
   vagy a **Releases** résznél közvetlenül a `Zene-Kereso.apk`-t.

**Ha nincs Actions:** Actions fül → **set up a workflow yourself** → másold be a
`.github/workflows/build.yml` tartalmát → **Commit changes**.

## Telepítés a telefonra

1. Másold az APK-t a telefonra (vagy töltsd le közvetlenül a telefonon).
2. Nyisd meg → engedélyezd az **Ismeretlen forrásból származó alkalmazások** telepítését.
3. Telepítés → megnyitás. A Play Protect figyelmeztethet (nem a Play Áruházból jön) → „Telepítés mindenképp”.

## Android Studióval

File → Open → ez a mappa → Build → Build APK(s).
