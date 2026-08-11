import { Actor, log } from 'apify';

const API_BASE = 'https://gathos.com/api/image2image';
const POLL_INTERVAL_MS = 3000;
const MAX_WAIT_MS = 5 * 60 * 1000;

async function readJsonSafe(response) {
    try {
        return await response.json();
    } catch {
        return {};
    }
}

const EXT_BY_CONTENT_TYPE = {
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
};

async function fetchAsBuffer(url) {
    // The "fileupload" input editor's URL lives in a private Apify store, so
    // fetch it with our own run token in case it requires authentication.
    const token = process.env.APIFY_TOKEN;
    const response = await fetch(url, token ? { headers: { Authorization: `Bearer ${token}` } } : undefined);
    if (!response.ok) {
        throw new Error(`Failed to download source photo (${response.status}) from ${url}`);
    }
    const contentType = response.headers.get('content-type') || 'application/octet-stream';
    const buffer = Buffer.from(await response.arrayBuffer());
    return { buffer, contentType };
}

async function stagePubliclyReadable(imageUrl) {
    // Gathos fetches image1_path itself, so the URL must be reachable
    // without our token. Re-host the photo in this run's own default
    // key-value store, which Apify serves via a public (optionally signed) URL.
    const { buffer, contentType } = await fetchAsBuffer(imageUrl);
    const ext = EXT_BY_CONTENT_TYPE[contentType.split(';')[0].trim()] || 'jpg';
    const key = `source-photo-${Date.now()}.${ext}`;
    const store = await Actor.openKeyValueStore();
    await store.setValue(key, buffer, { contentType });
    return store.getPublicUrl(key);
}

async function submitJob(apiKey, payload) {
    const response = await fetch(API_BASE, {
        method: 'POST',
        headers: {
            'X-API-Key': apiKey,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
    });
    const data = await readJsonSafe(response);
    if (!response.ok) {
        const retry = data.retry_after_seconds ? ` Retry after ${data.retry_after_seconds}s.` : '';
        throw new Error(`Gathos submit failed (${response.status}): ${data.error || data.message || 'Request failed'}.${retry}`);
    }
    if (!data.job_id) {
        throw new Error('Gathos submit response did not include a job_id.');
    }
    return data;
}

async function pollJob(apiKey, jobId) {
    const startedAt = Date.now();
    while (Date.now() - startedAt < MAX_WAIT_MS) {
        const response = await fetch(`${API_BASE}/jobs/${jobId}`, {
            headers: { 'X-API-Key': apiKey },
        });
        const data = await readJsonSafe(response);
        if (!response.ok) {
            throw new Error(`Gathos poll failed (${response.status}): ${data.error || data.message || 'Request failed'}.`);
        }

        if (data.status === 'completed') {
            const imageUrl = data.result?.image_url || data.result?.output_url || data.result?.url;
            if (!imageUrl) {
                throw new Error('Gathos job completed but no result image URL was returned.');
            }
            return imageUrl;
        }
        if (data.status === 'failed') {
            throw new Error(`Gathos job failed: ${data.error || 'unknown error'}`);
        }

        log.info(`Job ${jobId} status: ${data.status}${data.eta_seconds ? ` (~${data.eta_seconds}s remaining)` : ''}`);
        await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    }
    throw new Error(`Timed out waiting for Gathos job ${jobId} after ${MAX_WAIT_MS / 1000}s.`);
}

await Actor.init();

const input = await Actor.getInput();
const {
    apiKey,
    image,
    prompt,
    width = 896,
    height = 1152,
    steps = 8,
    guidance = 1.5,
    seed = -1,
    samplerName = 'euler',
    scheduler = 'flux2',
    referenceImageMegapixels = 1.0,
} = input ?? {};

if (!apiKey) {
    throw new Error('Input is missing "apiKey" (your Gathos i2i_live_ key).');
}
if (!image) {
    throw new Error('Input is missing "image" (upload a photo to convert into an avatar).');
}

log.info('Staging source photo in a publicly reachable store...');
const publicImageUrl = await stagePubliclyReadable(image);
log.info(`Source photo staged at ${publicImageUrl}`);

const payload = {
    prompt,
    width,
    height,
    seed,
    image1_path: publicImageUrl,
    steps,
    guidance,
    sampler_name: samplerName,
    scheduler,
    reference_image_megapixels: referenceImageMegapixels,
};

log.info('Submitting avatar generation job to Gathos...', { width, height, steps, guidance, seed });
const submitResult = await submitJob(apiKey, payload);
log.info(`Job submitted: ${submitResult.job_id}`);

const avatarUrl = await pollJob(apiKey, submitResult.job_id);
log.info(`Avatar ready: ${avatarUrl}`);

const imageResponse = await fetch(avatarUrl);
if (!imageResponse.ok) {
    throw new Error(`Failed to download generated avatar (${imageResponse.status}).`);
}
const contentType = imageResponse.headers.get('content-type') || 'image/png';
const buffer = Buffer.from(await imageResponse.arrayBuffer());

await Actor.setValue('OUTPUT', buffer, { contentType });

await Actor.pushData({
    sourceImageUrl: image,
    stagedSourceImageUrl: publicImageUrl,
    avatarImageUrl: avatarUrl,
    prompt,
    jobId: submitResult.job_id,
    width,
    height,
    seed,
    generatedAt: new Date().toISOString(),
});

log.info('Done. Avatar saved to the default key-value store as "OUTPUT" and recorded in the dataset.');

await Actor.exit();
