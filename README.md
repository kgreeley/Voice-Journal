# Voice Journal

A spoken journal that installs on a phone from the browser. Recordings, titles and notes are stored only on that phone.

## What leaves the phone

Nothing, unless you save a backup yourself. The only network traffic is downloading the app's own files from wherever it is hosted. The page's content security policy (`connect-src 'none'` in `index.html`) makes the browser refuse any other request. There are no accounts, analytics, dependencies or outside fonts.

The host can see that a device downloaded the app, as with any website. It never receives journal content.

## Install

The app is at https://kgreeley.github.io/Voice-Journal/ (the capitals matter).

iPhone: open the address in Safari, tap Share, then Add to Home Screen. Open it from the Home Screen before recording, because the Safari tab and the installed app keep separate storage.

Android: open the address in Chrome, then choose Install app from the menu.

## Limits

- Data is not encrypted by the app. Anyone who can unlock the phone can open the journal. Backup files are not encrypted either.
- Deleting the app deletes the journal. Use Backup regularly.
- Keep the app open while recording. Locking the phone or taking a call can stop the microphone; what was captured is kept.

## Develop

No build step. GitHub Pages publishes `main` from the repository root. Serve this folder over HTTPS, or on localhost. Bump `VERSION` in `sw.js` with every change, or installed phones keep the old files. Run the checks with `node tests/e2e.cjs` (needs Playwright).
