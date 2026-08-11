import fs from 'fs';
import { Actor, log } from 'apify';
import axios from 'axios';
import FormData from 'form-data';

await Actor.init();

const input = await Actor.getInput() ?? {};
const {
    gathosApiKey,
    images = [],
    personName = 'the birthday star',
    age,
    style = 'Cinematic',
    customPrompt,
    numFrames = 121,
    generateAudio = false,
    preventText = true,
    runId,
    pollEndpoint = 'https://gathos.com/api/v1/video-generation/jobs/{job_id}',
    pollIntervalSecs = 10,
    pollTimeoutSecs = 600,
} = input;

if (!gathosApiKey) {
    throw new Error('Input "gathosApiKey" is required (your Gathos vid_live_* key).');
}
if (!Array.isArray(images) || images.length === 0) {
    throw new Error('Input "images" must contain at least one image URL or local file path.');
}

const RUN_ID = runId || `birthday-${Date.now()}`;
const SUBMIT_URL = 'https://gathos.com/api/v1/video-generation';

// Server rounds/clamps requested frames to the nearest valid LTX count: (num_frames - 1) % 8 === 0, range 9-513.
function snapLtxFrames(rawFrames) {
    const clamped = Math.max(9, Math.min(513, Math.round(rawFrames)));
    return Math.max(9, Math.min(513, Math.round((clamped - 1) / 8) * 8 + 1));
}

function buildPrompt() {
    if (customPrompt) return customPrompt;
    const agePart = age ? `turning ${age} ` : '';
    return `A joyful birthday celebration: the person in the photo ${agePart}surrounded by colorful balloons and confetti, `
        + `a lit birthday cake nearby, warm festive party lighting, gentle cinematic camera push, candid happy smile, `
        + `celebratory mood, party streamers in the background, for ${personName}`;
}

function isLikelyUrl(value) {
    return /^https?:\/\//i.test(value);
}

const snappedFrames = snapLtxFrames(numFrames);
const results = [];

for (let i = 0; i < images.length; i++) {
    const imageRef = images[i];
    const sceneId = `scene-${String(i + 1).padStart(3, '0')}`;
    const prompt = buildPrompt();

    log.info(`[${sceneId}] Submitting job for image: ${imageRef}`);

    let submitRes;
    try {
        if (isLikelyUrl(imageRef)) {
            // JSON body with a public image_url
            const payload = {
                run_id: RUN_ID,
                scene_id: sceneId,
                prompt,
                mode: 'ti2av',
                image_url: imageRef,
                num_frames: snappedFrames,
                style,
                generate_audio: generateAudio,
            };
            if (preventText) payload.prevent_text = true;

            submitRes = await axios.post(SUBMIT_URL, payload, {
                headers: {
                    Authorization: `Bearer ${gathosApiKey}`,
                    'Content-Type': 'application/json',
                },
            });
        } else {
            // Treat as a local file path -> multipart upload (only works when the actor
            // runs somewhere that path is actually present on disk, e.g. local `apify run`).
            if (!fs.existsSync(imageRef)) {
                throw new Error(`Local image path does not exist inside the actor container: ${imageRef}`);
            }
            const form = new FormData();
            form.append('run_id', RUN_ID);
            form.append('scene_id', sceneId);
            form.append('mode', 'ti2av');
            form.append('image', fs.createReadStream(imageRef));
            form.append('prompt', prompt);
            form.append('num_frames', String(snappedFrames));
            form.append('style', style);
            form.append('generate_audio', String(generateAudio));
            if (preventText) form.append('prevent_text', 'true');

            submitRes = await axios.post(SUBMIT_URL, form, {
                headers: {
                    Authorization: `Bearer ${gathosApiKey}`,
                    ...form.getHeaders(),
                },
            });
        }
    } catch (err) {
        const detail = err.response?.data ? JSON.stringify(err.response.data) : err.message;
        log.error(`[${sceneId}] Submit failed: ${detail}`);
        results.push({ sceneId, imageRef, status: 'submit_failed', error: detail });
        continue;
    }

    let state = submitRes.data;
    const jobId = state.job_id;
    log.info(`[${sceneId}] job_id=${jobId} initial status=${state.status}`);

    const deadline = Date.now() + pollTimeoutSecs * 1000;
    const isDone = (s) => s?.video_url
        || ['completed', 'succeeded', 'success', 'failed', 'error'].includes(String(s?.status).toLowerCase());

    while (!isDone(state) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, pollIntervalSecs * 1000));
        try {
            const pollUrl = pollEndpoint.replace('{job_id}', encodeURIComponent(jobId));
            const pollRes = await axios.get(pollUrl, {
                headers: { Authorization: `Bearer ${gathosApiKey}` },
            });
            state = pollRes.data;
            log.info(`[${sceneId}] poll status=${state.status}`);
        } catch (err) {
            log.warning(`[${sceneId}] poll error: ${err.response?.data ? JSON.stringify(err.response.data) : err.message}`);
        }
    }

    if (!isDone(state)) {
        log.warning(`[${sceneId}] Timed out waiting for completion after ${pollTimeoutSecs}s.`);
    }

    results.push({
        sceneId,
        imageRef,
        jobId,
        status: state.status,
        videoUrl: state.video_url ?? null,
        error: state.error ?? null,
    });
}

await Actor.pushData(results);
await Actor.setValue('OUTPUT', results);

const okCount = results.filter((r) => r.videoUrl).length;
log.info(`Done. ${okCount}/${results.length} clips produced a video_url. Full results in the dataset / OUTPUT record.`);

await Actor.exit();
