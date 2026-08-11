# Gathos Birthday Scene Generator (Apify Actor)

Turns a set of uploaded photos into animated birthday-party video clips using
Gathos's `ti2av` mode (image + text → video).

## How it works

For each photo you provide, the actor:
1. Builds a birthday-themed prompt (balloons, confetti, cake, warm party
   lighting) — or uses your own custom prompt if you set one.
2. Submits a `POST /api/v1/video-generation` job to Gathos with
   `mode: "ti2av"` and that photo as the image input.
3. Polls the job until it finishes (or times out), then collects the
   resulting `video_url`.
4. Pushes one row per photo to the actor's dataset and to the `OUTPUT`
   key-value record, e.g.:

```json
{
  "sceneId": "scene-001",
  "imageRef": "https://example.com/photo1.jpg",
  "jobId": "abc-123",
  "status": "completed",
  "videoUrl": "https://.../scene-001.mp4",
  "error": null
}
```

Each photo becomes its own clip (`scene-001`, `scene-002`, ...) sharing one
`run_id` for the whole run.

## Input

| Field | Required | Notes |
|---|---|---|
| `gathosApiKey` | yes | Your `vid_live_*` key from Gathos → API Keys. |
| `images` | yes | Array of photo references — see **Providing images** below. |
| `personName` | no | Used in the auto-generated prompt. |
| `age` | no | Optional, added to the auto-generated prompt ("turning 30"). |
| `style` | no | One of the Gathos style labels (`Cinematic`, `Anime`, `Stylized 3D`, `New 3D`, `Warm 3D`, `2D Flat`, `Ghibli`, `Wool`). |
| `customPrompt` | no | Overrides the auto-generated prompt for every clip. |
| `numFrames` | no | Default 121; auto-snapped to a valid LTX frame count. |
| `generateAudio` | no | Default `false` (silent MP4). Set `true` for Gathos-generated ambient audio. |
| `preventText` | no | Default `true` — asks Gathos to suppress burned-in captions. |
| `runId` | no | Auto-generated if omitted. |
| `pollEndpoint` | no | See **Important: confirm the polling URL** below. |
| `pollIntervalSecs` / `pollTimeoutSecs` | no | Defaults 10s / 600s per clip. |

## Providing images ("user uploads images")

Apify actors run in the cloud and don't have a native multi-file upload
widget, so there are two supported ways to hand it photos:

**1. Public URLs (recommended, works on Apify's cloud platform)**
Have your app/front-end upload the user's photos somewhere reachable
(e.g. an Apify Key-Value Store record, S3 bucket, Cloudinary, imgur) and pass
those `https://` URLs in the `images` array. The actor sends them straight
through as `image_url`.

If you want, I can also build you a tiny wrapper (web form or a second
"upload" actor) that takes raw file uploads from a browser, stores them in an
Apify Key-Value Store, and hands this actor the resulting URLs automatically
— just say the word.

**2. Local file paths (local runs only)**
If you run the actor locally (`apify run`) with the photos mounted into the
container, you can put absolute paths (e.g. `/home/myuser/photos/pic1.jpg`)
directly in `images`. The actor detects non-URL entries and uploads them to
Gathos via multipart form-data, matching Gathos's documented local-upload
pattern.

## Polling

The submit endpoint (`POST /api/v1/video-generation`) and its 5-field
response shape (`job_id`, `status`, `error`, `video_url`,
`input_image_url`) are documented in the Gathos "Video Generation" docs tab.
Polling uses `GET {submit_url}/jobs/{job_id}` per Gathos's "Polling Jobs"
docs tab, so this actor defaults `pollEndpoint` to
`https://gathos.com/api/v1/video-generation/jobs/{job_id}`. If Gathos ever
changes that path, update the `pollEndpoint` input field (it supports a
`{job_id}` placeholder) — no code change needed.

## Running locally

```bash
npm install
apify run
```

## Deploying to Apify

```bash
apify login
apify push
```
