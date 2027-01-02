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
0–10 s colourful bouquet builds (sunflowers, roses, gerberas, daisies, hydrangeas) · 11.6 s golden whirlpool ·
13.5 s the whirlpool collapses into a star and explodes (flash + shockwave) · 14.5 s the photo's characters fly back
and lock in from the centre outward as the photo swings round to face you · 18.3 s a shine sweeps across ·
19.5 s gold frame and mini flowers · 20.7 s message is written · 24 s+ fireworks, floating hearts, petals ·
27.5 s replay button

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
