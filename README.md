# Happy Birthday page

A 3D sunflower bouquet drawn from thousands of tiny letters. It dissolves and rebuilds as the
photo, then writes the birthday message. Touching the screen makes sparkle waves.
It's made for phones, and works on desktop too.

## Personalise (no code changes)
1. Replace the photo (e.g. `vijay.jpeg`) and the audio (e.g. `music.mp3`) in this folder.
2. Edit `config.js`: `greeting`, `name`, `photo`, `audio`.

The photo is turned into letters automatically when the page opens, so any photo works.
A square-ish photo with the face near the centre or top looks best.

## Test locally
Double-click `index.html`, or run `python3 -m http.server 8000` and open http://localhost:8000

## Timeline
0–4.5 s rose stems grow out of the soil and leaves unfold · 4.5–6.5 s buds appear · 6.2–9.6 s they open into
red, pink and white roses · 9.5–11 s the stems gather into a bouquet, a pink paper wrap forms and a red satin bow
is tied, petals fall · 13 s golden whirlpool · 14.9 s the whirlpool collapses into a star and explodes ·
15.9 s the photo assembles as **hex art** (the bytes of the name in `config.js`, e.g. `56 69 6A…` for "Vijaykumar")
while it swings round to face you · 19.7 s the hex art dissolves, centre outward, into the real photo ·
20.9 s mini roses bloom around it · 22.1 s message is written · 25.5 s+ fireworks, hearts, petals ·
28.9 s replay button

**Touch the photo** (after it has turned clear) and that spot turns back into hex art for a moment.

## Photo tips
The photo is drawn as colour ASCII art: each character is chosen by brightness.
For the sharpest result, use a photo at least 600–800 px wide with the face large in the frame.
A photo of any size or shape works.
Opened straight from disk (double-click), browsers block reading the photo's pixels, so the page uses a
simpler painted-character style. On GitHub Pages (or any web server) you get the full ASCII art.

## Publish on GitHub Pages
Push these files to the repository. Then go to **Settings → Pages**, choose
**Deploy from a branch**, pick `main` and `/ (root)`, and save.
The site appears at `https://<user>.github.io/<repo>/`.

Phones only play sound after a tap, which is why the page opens with a "Tap to open" screen.
