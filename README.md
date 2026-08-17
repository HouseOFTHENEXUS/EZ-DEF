# EZ-DIT

EZ-DIT (Electric Zay Defensive Interrupt Trainer) is a lightweight, browser-based Turtle Mode shadowboxing timer. It runs entirely on the device: there is no account, backend, camera access, or cloud database.

## Run locally

The project has no build step or package dependencies. Serve the project directory with any static HTTP server; do not open `index.html` directly, because browsers disable service workers on `file://` pages.

For example, with Python installed:

```powershell
python -m http.server 8080
```

Then open <http://localhost:8080>.

## Test

With Node.js 20 or newer installed, run the dependency-free timing test suite:

```powershell
npm test
```

The suite checks bounded random intervals, anti-rhythm behavior, recovery lockout, the round-end guard, real-timestamp statistics, validation, and time formatting.

## Install and use offline

Visit the app once while online so its service worker can cache the application shell. After the service worker activates, the timer, cues, settings, and local session history work without a network connection. Use the browser's **Install app** or **Add to Home Screen** command when available.

Audio still requires a user gesture in many browsers; starting or resuming a session provides that gesture. Fullscreen and screen wake lock are optional browser capabilities, so the session continues normally when either is unavailable or denied.

## Deploy

Upload the complete directory to any static host. All application URLs are relative, so deployment works at a domain root or a repository subpath.

- **GitHub Pages:** publish this directory from the repository root (or copy it to `docs/`) and select that folder in Pages settings.
- **Netlify:** drag the directory into Netlify Drop, or deploy the repository with no build command and `.` as the publish directory.
- **Vercel:** import the repository as a static project with no framework preset and `.` as the output directory.

Production PWA features require HTTPS. Static hosts normally provide it automatically; `localhost` is treated as secure for development.

## Project files

```text
index.html                 App shell
styles.css                 Responsive visual design
app.js                     Session state and UI behavior
timing-core.js             Timing/randomization helpers
timing-core.test.mjs        Dependency-free timing tests
package.json                Test command and ES module metadata
manifest.webmanifest       Install metadata
sw.js                      Offline cache and update behavior
icons/                     SVG and raster install icons
tools/generate_icons.py    Reproducible raster icon generator
```

Settings and history are stored only in the current browser's `localStorage`. Clearing site data removes them.
