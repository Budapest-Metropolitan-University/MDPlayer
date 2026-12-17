# MDPlayer

PDF- és videóvetítő bemutatókhoz, kiértékelésekhez és vizsgákhoz – a METU Média Design szak saját eszköze.

A hétköznapi vetítőprogramok frissítésekkel, bejelentkezési ablakokkal és felugró üzenetekkel zavarhatják meg a bemutatót. Az MDPlayer teljesen offline működik: nem frissít magától, nem kér bejelentkezést, és vetítés közben a képernyő sem alszik el.

## Letöltés

A kész programot a **[Releases](../../releases/latest)** oldalon találod:

| Gép | Fájl |
|---|---|
| Windows 10 / 11 | `MDPlayer-Windows-<verzió>.zip` |
| Intel processzoros Mac | `MDPlayer-Mac-Intel-<verzió>.zip` |
| M1–M4 chipes Mac | `MDPlayer-Mac-AppleSilicon-<verzió>.zip` |

Telepíteni nem kell: kicsomagolás után indítható. A használati útmutató a csomagban lévő `OLVASS_EL.txt` fájlban van, a program súgója pedig az F1 vagy a `?` billentyűvel nyílik.

## Amit tud

- **PDF-vetítés** lapozóval (prezenter-távirányítóval) vagy billentyűvel. A dián a hivatkozással jelölt helyen GIF-et és videót játszik le; a webes hivatkozások teljes képernyős ablakban nyílnak meg.
- **Videólejátszás** kockánkénti léptetéssel, időkóddal, indítási késleltetéssel (0–5 mp), elrejthető kezelőfelülettel.
- **Lejátszási lista** egy egész vizsganap anyagához, a lista ellenőrzésével (hiányzó fájlok, nem lejátszható videók).
- **Átkódolás:** a nem lejátszható videókat (pl. ProRes) a beépített FFmpeg alakítja H.264-re.

### Videó vagy GIF a PDF-ben

A PDF magától nem tud mozgóképet lejátszani, ezért a dián egy **hivatkozás** jelöli a helyét. A szerkesztőprogramban (InDesign, Illustrator, PowerPoint, Keynote, Figma) rajzolj egy hivatkozást a mozgókép helyére, és címnek írd be a fájl nevét, pl. `sc0010.mp4`. A fájl a PDF mellett (vagy egy almappájában) legyen.

Kiegészítők a név után: `#katt` (kattintásra indul), `#ismetel`, `#teljes` (teljes képernyő), `#nema` (hang nélkül) – például `sc0010.mp4#teljes&katt`.

---

## Fejlesztés

A program [Electron](https://www.electronjs.org/) alapú: a felület HTML, CSS és JavaScript, a PDF-eket a [pdf.js](https://mozilla.github.io/pdf.js/) jeleníti meg.

### Első lépések

1. Telepítsd a [Node.js](https://nodejs.org/) LTS-változatát (egyszer kell).
2. Töltsd le a tárolót (GitHub Desktop: *Clone repository*, vagy `git clone`).
3. A tároló mappájában, terminálban:

   ```
   npm install
   npm start
   ```

   Az `npm install` letölti az Electront, a pdf.js-t és a fejlesztéshez használt FFmpeget; az `npm start` elindítja a programot.

### A mappák

| Mappa / fájl | Mire való |
|---|---|
| `src/main.js` | a főfolyamat: ablak, fájlok megnyitása, átkódolás, kijelzők |
| `src/preload.js` | a felület és a főfolyamat közötti engedélyezett csatornák |
| `src/app/index.html` | a felület szerkezete (főmenü, PDF-, videó- és képnézet, súgó) |
| `src/app/style.css` | a megjelenés: színek, betűk, elrendezés |
| `src/app/app.js` | a felület működése: lista, PDF-vetítés, videólejátszó, billentyűk |
| `build/` | programikonok és a Mac-csomag beállításai |
| `docs/` | a csomagokba kerülő `OLVASS_EL.txt` szövegek |
| `pelda/` | kipróbálható bemutató (PDF hivatkozott videókkal, GIF-fel, ProRes-szel) |
| `scripts/` | segédprogramok a csomagkészítéshez |

### Csomag készítése a saját gépeden

```
npm run build:win          # Windows (Windowson futtatva kerül bele a programikon)
npm run build:mac-intel    # Intel Mac
npm run build:mac-arm      # Apple Silicon Mac
```

Az eredmény a `dist/` mappába kerül.

### Új kiadás

A kiadásokat a GitHub készíti el (lásd `.github/workflows/release.yml`):

1. Írd át a verziószámot a `package.json`-ban (pl. `1.0.1`), és töltsd fel a változást.
2. Készíts egy címkét (*tag*) a verziószámmal, `v` előtaggal (pl. `v1.0.1`), és töltsd fel. GitHub Desktopban: *History* → jobb kattintás a legutóbbi változáson → *Create Tag…*, majd *Push*.
3. Néhány perc múlva a Releases oldalon megjelenik a három csomag.

### Közös munka

Mindenki külön ágon (*branch*) dolgozzon, és a változást *pull request*-ként küldje be; a `main` ágra csak átnézett változás kerüljön.

## Licenc

Az MDPlayer kódja [MIT licenc](LICENSE) alatt szabadon használható és továbbfejleszthető.
A programba épített összetevők saját licence: Electron (MIT), pdf.js (Apache 2.0), FFmpeg (GPL – a csomagban a `resources/bin` mappában, ill. Macen az `MDPlayer.app/Contents/Resources/bin` mappában).
