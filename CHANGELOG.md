# Changelog

## 1 Dec 2026

- Added a description of the files a run saves, so they are labelled on Apify. The way the tool works is unchanged.

## Listing correction (30 November 2026)

- Added a warning: the AI can change small letters and numbers. Listing text made more careful. The tool itself is unchanged.

## Security fix (28 November 2026)

- Image links that point to private or local network addresses are now refused however the address is written, on the first link and after redirects. The address is checked again at the moment of connecting. Refused images are marked failed and not charged.

## 0.1 (first release)

- AI upscaling with Real-ESRGAN (realesr-general-x4v3) running inside the Actor: no API key or third-party account.
- Upscale to a target size in megapixels (4 MP by default, up to 32 MP), up to 10× per side.
- Batch from image URLs, any dataset, or as an integration after a scraper.
- Images already at the target size are skipped for free; failed images are never charged.
- Billing per output megapixel (rounded to the nearest), respecting the run's maximum cost.
- Keeps transparency for PNG and WebP; JPG output puts transparent areas on white.
- Turns EXIF-rotated photos upright, outputs sRGB at 300 DPI, refuses private network URLs.
- Built-in `sample` picture for the example input, so it no longer depends on another website.
- Downloads are retried when an image host says it is busy (HTTP 429, 502, 503, 504).
- Clearer stock photo wording; integration steps updated.
- Empty values are left out of results, so they pass Apify's dataset check.
- If a run isn't allowed to read a dataset, the error now says how to fix it. Integration steps point to the JSON tab.
- A restarted or resurrected run skips finished images, so they are not processed or charged again.
- The AI now reads every original at its full size, in one pass. Shrinking it first (to save work) could garble small text. Enlargement beyond 4x per side is an ordinary resize.
- Billing is now per megapixel of the original (minimum 1) instead of the output. Originals over 8 MP that would need enlarging are refused and not charged.
