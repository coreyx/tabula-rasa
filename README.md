# Tabula Rasa

An open-source tab manager for Chrome: save your open tabs into groups, organize them into nested folders by drag and drop, search, restore, and never lose them.

Version 0.1.0. See [RELEASE_NOTES.md](RELEASE_NOTES.md) for what it does and [CHANGELOG.md](CHANGELOG.md) for changes.
The specification is in [spec/tabula-rasa](spec/tabula-rasa).

## Install a release

1. Download `tabula-rasa-<version>.zip` and unzip it into a folder you'll keep.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the unzipped folder (the one that contains `manifest.json`).

## Build from source

Requires Node.js 22 or later.

```sh
npm ci
npm run build      # builds the extension into dist/
npm run zip        # packs dist/ into tabula-rasa-<version>.zip
```

Load `dist/` with **Load unpacked** as above. After rebuilding, click the reload icon on the extension's card.

## Checks

```sh
npm run lint        # ESLint, including a rule that keeps UI text in the message catalogue
npm run coverage    # unit and component tests with coverage thresholds
npm run i18n:check  # the English message catalogue matches the code
npm run e2e         # end-to-end tests in Chromium against dist/ (needs `npx playwright install chromium` once)
node scripts/bench-fixture.mjs   # writes a 20,000-tab backup for trying performance by hand
```

CI runs the same checks from `.github/workflows/ci.yml`, which works on GitHub Actions and on a Forgejo runner with the `ubuntu-latest` label.

## Licence

MIT. See [LICENSE](LICENSE).
