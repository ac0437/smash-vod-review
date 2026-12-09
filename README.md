# Smash VOD Hit Review

A browser app for reviewing Super Smash Bros. Ultimate match videos. Open a recording and the app reads the damage percent counters frame by frame, then builds:

- a list of every hit and stock loss, with timestamps you can click to jump to
- a timeline with a tick for each hit
- match stats per player: hits landed, damage dealt and taken, percent per hit, KOs, hits per KO, and trades

It also has frame-by-frame stepping, 0.25× and 0.5× playback, hit-to-hit skipping, and a box on each hit to tag which move it was.

Everything runs in your browser. The video is never uploaded anywhere.

## Using it

Open the GitHub Pages link for this repo, or serve the folder with any static file server. Click **Open video**, choose a match recording, and keep the tab visible while it scans. A scan takes roughly as long as the video.

Characters are recognized from their HUD portrait. The app knows Sora and Kazuya out of the box. For any other character, type the name once in the player box and the app remembers that portrait in your browser for future scans.

Scans, player names and move tags are saved in your browser's local storage, so they stay in that browser only.

## Limits

- Built for 1v1 matches recorded at 1280×720 with the standard Ultimate HUD. Other resolutions, team battles, or overlays that cover the HUD won't read correctly.
- A "hit" is a visible step in the percent counter. Several hits hidden by the damage flash count as one, so hit counts run low. Damage totals are exact.
- Hits are detected when the percent changes, roughly 16–27 frames after the hit lands. The "Detection delay" setting shifts the timestamps back.
- If the computer drops frames during the scan, a few small hits can merge.

## How it works

| File | What it does |
| --- | --- |
| `js/scanner.js` | Finds the percent digits by their dark outline and matches each one against trained glyph shapes |
| `js/timeline.js` | Cleans the per-frame readings into hits, stock losses and the game end |
| `js/portraits.js` | Fingerprints the HUD portraits to recognize characters |
| `js/app.js` | Player, hit list, stats, and the scan loop (plays the video in a hidden element and reads each frame) |
| `js/data/` | Trained digit shapes, known portraits, and move names from the frame data sheet |
| `tools/python/` | The original Python reader and the scripts used to train the digit shapes (OpenCV, Tesseract) |

There is no build step. Any static file host works.

## Hosting on GitHub Pages

In the repo, go to **Settings → Pages**, set the source to **Deploy from a branch**, and pick `main` with the `/ (root)` folder. The app is then served at `https://<username>.github.io/<repo>/`.

## Credits

Move names come from the community [Super Smash Bros. Ultimate frame data sheet](https://docs.google.com/spreadsheets/d/16fmsoqDoQaR1eteVk2uuzIH2DB4iQHVrqiG8VRbRA7Q/), which its author offers free to use.
