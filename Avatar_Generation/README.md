# AI Avatar Generator (Gathos)

Upload a photo and get back a stylized avatar that stays recognizable as the same person — same facial identity, approximate age, hairstyle, skin tone, facial structure, eye/nose shape, smile, and distinctive features.

## Input

| Field | Required | Description |
|---|---|---|
| `apiKey` | yes | Gathos image-to-image API key (`i2i_live_...`) |
| `image` | yes | Upload a clear, front-facing photo |
| `prompt` | no | Avatar style instructions (identity-preserving default provided, editable) |
| `width`, `height`, `steps`, `guidance`, `seed`, `samplerName`, `scheduler`, `referenceImageMegapixels` | no | Gathos image2image tuning params, sensible defaults included |

## Output

- **Key-value store** record `OUTPUT` — the generated avatar image.
- **Dataset** item — source image URL, avatar URL, prompt used, job id, and generation params.
