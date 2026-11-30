# Publishing checklist: AI Image Upscaler

No third-party account or key is needed: the AI model runs inside the Actor. Running costs are deducted from your earnings by Apify, so publishing costs you **$0 upfront**.

## 1. Upload to Apify

```powershell
apify login
```

```powershell
apify push
```

`apify login` asks for your API token: copy it from Apify Console → Settings → API & Integrations and paste it only into the terminal. `apify push` builds the Actor in your account. It stays private until you publish it.

The build uses a Debian-based Node.js image (see `Dockerfile`), because the AI runtime needs it. The build log should end with `sharp and onnxruntime-node load OK`.

## 2. Check it on the platform (uses the free plan's $5 monthly credit)

1. Run it once in Console with the default input (`sample`, the built-in test picture). It should finish in under a minute with 1 image upscaled. Apify's daily test uses this same input. Also try one real image link of your own.
2. Note the run's **Usage** in the run detail. Expect roughly 0.03–0.04 compute units for one 4 MP image. If it's much higher, Apify's CPUs are slower than this PC; raise the price below accordingly.
3. **Settings → Actor permissions:** keep **Limited permissions**.
4. In **Settings → Integrations**, set the integration input prefill to `{ "datasetId": "{{resource.defaultDatasetId}}" }`. Then connect it after another Actor and check that it can read that run's results (not yet tested on Apify).

## 3. Published 27 Nov (build 0.1.6)

https://apify.com/abzalp/ai-image-upscaler

| Event (exact) | Title | Price |
|---|---|---|
| `apify-actor-start` | Actor Start | $0.00005 per GB |
| `input-megapixel` (primary) | Original megapixel | **$0.02** per megapixel of the original, rounded to nearest, minimum 1 |

Minimum run limit $0.05. Apify's automatic Result charge removed. AI Act: see UPLOAD-CHECKLIST.md (probably ordinary editing, not certain).

### How it works now

One AI pass on the original at full size (never shrunk first: that garbled small text), then resize to the target. Originals over 8 MP that need enlarging are refused and not charged.

### Measured on Apify (27 Nov)

| Original | Memory | Time | Cost | Kept after 20% and costs (before tax and bank fees) |
|---|---|---|---|---|
| 0.17 MP sample (billed 1) | 4 GB | 9 to 13 s | $0.0023 to $0.0031 | about $0.013 |
| 2.07 MP (billed 2) | 4 GB | 91 s, peak 526 MB | $0.020 | about $0.012 |
| 7.78 MP (billed 8) | 2 GB | 702 s, peak 874 MB | $0.078 | about $0.050 |

An original just under 1.5 MP is billed as 1: expected to be close to break-even (not measured). Priced stop-and-resurrect: stopped after 1 of 2 images, 3 megapixels charged in total, nothing repeated. 23 local tests.

## Security fix, build 0.1.7 (28 Nov): live

**Problem:** the address check matched text, so `http://[::ffff:127.0.0.1]/` and `http://[::ffff:169.254.169.254]/` got through. On this PC the old code reached a private test server this way. The name was also looked up separately from the connection. What could be reached on the live Actor wasn't tested.

**Fix** (`src/http.js`): address ranges checked with `net.BlockList`, and the connection itself uses the checked lookup, on the first link and each redirect. New tests in `test/guard.test.js`. 28 local tests pass.

**On Apify, build 0.1.7:**
- Refused and not charged: two disguised addresses, `localtest.me` (a name that points to this machine), and redirects to a plain and a disguised private address (through postman-echo.com).
- Worked: one public image, directly and through a redirect (2 megapixels charged for the 2).
- Example input before and after making it live: 10 to 12 s, $0.0024 to $0.0029 (inside the earlier range).

A name that changes between the check and the connection was tested only on this PC. Not rerun on this build: large originals, restart, spending limit, reading a dataset (that code didn't change). Last build before the fix: 0.1.6 (has the gap). The version's saved build tag is now `beta`.

## Rebuilding the model (only if needed)

`model/realesr-general-x4v3.onnx` was converted from the official weights (GitHub release v0.2.5.0, SHA-256 `8dc7edb9…96292`) with `model/export.py`. The ONNX output matched PyTorch to within 0.000004.


## 30 November 2026: listing text correction

- Added a warning: the AI can change small letters and numbers. Listing text made more careful. The tool itself is unchanged. Removed the badge header and the link to the switched-off YouTube Transcript tool.
