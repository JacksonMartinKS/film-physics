# Film Physics

See a photo or video the way film or an old camera tube would have recorded it. Halos, grain, colour shifts and light
trails come from a physical model of light going through a lens, into the film, through the developer and onto a print.

Everything runs in the browser on your own device. Nothing is uploaded, there is no server and there is nothing to build.

Live: https://jacksonmartinks.github.io/film-physics/

## Deploy (GitHub Pages)

1. Create a public repo named `film-physics`.
2. On a computer, open **Add file → Upload files** and drag in everything *inside* this folder, subfolders included. Commit.
   (Phones can't upload folders through GitHub's website.)
3. Settings → Pages → Build and deployment → Source: **Deploy from a branch**, Branch: **main**, folder **/ (root)** → Save.
4. After a minute or so the site is live at `https://jacksonmartinks.github.io/film-physics/`.

Another repo name works too: every path in the site is relative. Only the share-image address in `index.html` and
`how.html` (`og:image`) contains the full URL.

To try it on a computer first, run `python3 -m http.server` in this folder and open http://localhost:8000. Opening
`index.html` directly won't work, because browsers block scripts and workers from loading that way.

## Using it on a phone

- In Chrome, choose **Add to Home screen** or **Install**. It then opens like an app, works offline and shows up in the
  share menu.
- Best input: RAW. Turn it on in the camera's settings, then open the `.dng` from the Files app, not from Photos.
- Clips: slow motion (240 frames a second) gives the tube camera the most to work with.

## What each look does

| Look | What is simulated |
| --- | --- |
| Tungsten 800 | Film balanced for lamp light with no light-absorbing backing, so bright light bounces off the back of the plastic and makes red halos |
| Daylight 400 | Film balanced for sun, with the backing in place |
| Black and white 400 | One light-sensitive layer, coarse grain |
| Slide 100 | Developed twice to a positive: steep, saturated, no print step |
| Slide film, print chemistry | Slide film developed as a negative, printed as if it had an orange mask |
| Print film, slide chemistry | Print film developed to a positive, orange mask left in |
| Loaded backwards | Light goes through the base first, so the red layer gets most of it |
| Instant print | Dyes racing to the surface against developing silver, with temperature and time |
| Fresh tube, Worn tube, Long trails | A charged plate read by a beam that leaves some of each frame behind |
| Movie film | The photo model on every frame, at 8 mm size, with a half-open shutter |

The page `how.html` explains the model and says which numbers are measured, calculated or chosen.

## Files

| File | Job |
| --- | --- |
| `js/dng.js`, `js/lights.js`, `js/decode-worker.js` | Read RAW files and rebuild clipped lights, off the main thread |
| `js/jpeg.js` | Read JPEGs and their highlight maps, write JPEGs with the date but no location |
| `js/film.js`, `js/instant.js`, `js/tube.js` | The simulations, as WebGL 2 shaders (`js/gl.js` is the thin layer under them) |
| `js/looks.js` | Every film, lens and tube as a set of numbers. Start here to change or add a look |
| `js/video-io.js`, `js/live.js` | Clips in and out, live camera |
| `js/app.js`, `js/viewer.js`, `js/strip.js`, `js/theme.js` | Interface |
| `sw.js`, `manifest.webmanifest` | Offline use, installing, share menu |

After changing files, visitors get the new version the next time they load the page while online.

## Tested with

RAW reading is tested on Pixel 9 Pro files (12 and 50 MP, main and ultrawide). Other DNGs that are uncompressed or use
lossless JPEG should work; JPEG XL and lossy DNGs are not supported. Saving clips needs a browser with WebCodecs, such as
Chrome on Android or on a computer.

## Credits

- Reads and writes video with [Mediabunny](https://github.com/Vanilagy/mediabunny), MPL 2.0 (`vendor/mediabunny/`)
- Barlow typeface, SIL Open Font License (`fonts/OFL.txt`)
- The sample scene is an original 3D render made for this page

Film types here are generic models, not copies of any brand's product.
