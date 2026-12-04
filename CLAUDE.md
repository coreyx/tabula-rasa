# Project Instructions

## Project overview

Tabula Rasa is an open-source Chrome (Manifest V3) extension that saves open tabs into
groups and folders and restores them later. It's built with TypeScript, React and Vite. The
spec it was built from is in [spec/tabula-rasa](spec/tabula-rasa/).

## Build & test

- Install: `npm ci`
- Dev build with watch: `npm run dev`
- Production build: `npm run build` (output in `dist/`, load it unpacked in Chrome)
- Type check: `npm run typecheck`
- Lint: `npm run lint`
- String catalogue check: `npm run i18n:check`
- Unit tests: `npm test` (with coverage: `npm run coverage`)
- Browser tests: `npm run e2e` (needs `npx playwright install chromium` first)
- Package the zip: `npm run zip`

## Workflow

This project follows the SpecDevShip spec-driven workflow. The skill pack is installed on each
contributor's machine and is not part of this repo. The active spec is named in
`.specdevship/current-spec`, and commits made for a spec carry `Spec:` and `Task:` trailers.
