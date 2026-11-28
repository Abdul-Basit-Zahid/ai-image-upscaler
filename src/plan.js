// Pure sizing logic: how much to upscale each image and what it will cost.

/** Largest enlargement per side (4x by the AI, the rest by an ordinary resize). */
export const MAX_FACTOR = 10;
/** Largest target size; keeps memory well within a 4 GB run. */
export const MAX_TARGET_MEGAPIXELS = 32;

/**
 * Works out the upscale factor needed to reach a target size in megapixels.
 * @returns {{ action: 'upscale'|'skip', factor: number, outWidth: number, outHeight: number, outMegapixels: number, reachesTarget: boolean }}
 */
export function planUpscale({ width, height, targetMegapixels, minFactor = 1, skipIfLargeEnough = true }) {
    if (!(width > 0 && height > 0)) throw new Error('Could not read the image dimensions.');
    const inputMp = (width * height) / 1e6;
    if (inputMp >= targetMegapixels && skipIfLargeEnough) {
        return { action: 'skip', factor: 1, outWidth: width, outHeight: height, outMegapixels: round2(inputMp), reachesTarget: true };
    }
    // Smallest factor that reaches the target, rounded up to 2 decimals.
    let factor = Math.sqrt((targetMegapixels * 1e6) / (width * height));
    factor = Math.ceil(factor * 100) / 100;
    factor = Math.max(factor, minFactor, 1);
    const capped = Math.min(factor, MAX_FACTOR);
    const outWidth = Math.round(width * capped);
    const outHeight = Math.round(height * capped);
    const outMegapixels = (outWidth * outHeight) / 1e6;
    return {
        action: 'upscale',
        factor: capped,
        outWidth,
        outHeight,
        outMegapixels: round2(outMegapixels),
        reachesTarget: outMegapixels >= targetMegapixels - 0.01,
    };
}

/**
 * Megapixels billed for one image, measured on the ORIGINAL because the AI's work grows with it:
 * rounded to the nearest whole megapixel, at least 1. So a 1920x1080 original (2.07 MP) is billed as 2.
 */
export function billableMegapixels(width, height) {
    return Math.max(1, Math.round((width * height) / 1e6));
}

function round2(x) {
    return Math.round(x * 100) / 100;
}

/** Common field names that hold an image URL in scraper datasets. */
export const IMAGE_FIELD_GUESSES = ['imageUrl', 'image', 'imageURL', 'image_url', 'img', 'thumbnailUrl', 'thumbnail', 'displayUrl', 'photoUrl', 'photo', 'url'];

/** Picks the image URL from a dataset item, using the given field or common names. Supports "a/b" paths. */
export function pickImageUrl(item, field) {
    const get = (obj, path) => path.split('/').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj);
    const candidates = field ? [field] : IMAGE_FIELD_GUESSES;
    for (const f of candidates) {
        let v = get(item, f);
        if (Array.isArray(v)) v = v[0];
        if (v && typeof v === 'object') v = v.url || v.src;
        if (typeof v === 'string' && /^https?:\/\//i.test(v)) return v;
    }
    return null;
}
