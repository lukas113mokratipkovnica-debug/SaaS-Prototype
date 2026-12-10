# Voice layer (branch `voice`)

Status: first slice built (`intelligence/voice`); no speech provider is wired and nothing is exposed over HTTP yet.

## What exists

`@saas/intel-voice`: provider-neutral ports (`SpeechToText`, `TextToSpeech`, `AssistantAnswer`), an utterance assembler, a phrase segmenter, one half-duplex voice turn and a session loop. It has no dependencies and no network code. The assistant answer is injected, so the platform's assistant runtime (F4) stays the only place that decides and acts; the voice layer only turns speech into a user message and an answer into speech.

## Rules the slice follows

- Workspace and user come from the verified session (`VoiceAccess`), never from audio or transcript text.
- Events carry lengths and counts only, never transcript or answer text.
- Bounded everything: transcript length, answer length, phrase queue, consecutive failures; abort stops listening, the assistant stream and playback.
- No provider names, keys or `.env` handling in this package.
- Languages and exit phrases are supplied by the caller; nothing is hard-coded to one language.

## Not done (needs decisions)

1. Speech providers behind the ports. `docs/INTEGRATIONS.md` lists self-hosted candidates (whisper-large-v3, Kokoro-82M); a hosted provider would need its own entry, data-residency review and consent (audio leaves the platform).
2. Route and session wiring in `apps/api` (per-user consent, rate and budget limits through the existing gateway budgets).
3. Audio retention: this slice stores none; any recording needs a retention period (D-11).
4. Browser capture and playback (apps/web) and its accessibility review.
5. Independent security review (audio and consent are security-relevant).
