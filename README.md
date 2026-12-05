# Centauri Lift

Workout tracker for Centauri Lifting Club, served at https://lift.centauriliftingclub.com.

A static, dependency-free PWA: plain HTML/CSS/JS, no build step. All data stays in the
browser's localStorage on the user's device; Tools → Export/Import moves it between devices.

- `index.html`, `styles.css`, `app.js`: the app
- `exercises.js`: built-in exercise library and muscle groups
- `sw.js`, `manifest.webmanifest`, `icons/`: offline support and home-screen install
- `.github/workflows/deploy.yml`: deploys to GitHub Pages on push to `main`

Run locally: `python3 -m http.server` in this folder, then open http://localhost:8000.

When you change app files, bump `CACHE` in `sw.js` so installed copies pick up the update.
