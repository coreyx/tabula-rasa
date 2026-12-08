# Store promo tiles

The two optional promo images for the Chrome Web Store listing. Upload each into its own box on the Store listing tab;
neither can be localized.

| File | Dashboard box |
|---|---|
| `small-440x280.png` | Small promo tile |
| `marquee-1400x560.png` | Marquee promo tile |

Regenerate them after a change to the icon, the brand colours or the tagline:

```
node scripts/make-promo.mjs
```

It needs Playwright's Chromium (`npx playwright install chromium`). The text uses the Segoe UI font where available, so
run it on Windows to reproduce the committed images. Look at both before committing.
