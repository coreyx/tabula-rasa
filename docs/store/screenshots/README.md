# Store screenshots

The four 1280 x 800 images for the Chrome Web Store listing. They are made, not hand-taken, from an invented library
(every tab is on an `example.*` address), so they never show a real library. Captions are in
[`../listing.md`](../listing.md).

Regenerate them after any change to how the app looks:

```
npm run build
STORE_SCREENSHOTS=1 npx playwright test e2e/store-screenshots.spec.ts
```

The spec skips itself unless `STORE_SCREENSHOTS` is set, so normal test runs and CI don't write files. Look at every
image before committing it.
