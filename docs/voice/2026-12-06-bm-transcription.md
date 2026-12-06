# BM voice transcription: options and results

## The failure (25 Nov test)
Whisper small (multilingual, in the browser via transformers.js) on a 3 min 40 s Bahasa Melayu role-play:
- English text that nobody said, and parts translated to English instead of transcribed,
- one word looped (`Sosial` about 50 times),
- still happened with language forced to Malay and cleaned audio.

## Why it fails (root causes, not symptoms)
1. **Greedy decoding with no fallback.** OpenAI's reference Whisper retries a window at a higher temperature when the output is too repetitive. transformers.js does not, so one stuck window stays stuck.
2. **Silence and noise are sent to the model.** Whisper was trained on subtitles. Given silence, it produces subtitle filler ("Terima kasih kerana menonton") or repeats itself.
3. **Small multilingual models are weak in Malay.** Malay is a small share of Whisper's training data, and Malaysian clinical speech mixes BM, English and Manglish. The small model drifts towards English.
4. **No length cap.** A 30 s window can emit hundreds of tokens of loop.

Causes 1, 2 and 4 are pipeline problems and are fixed in code whatever model we use. Cause 3 is a model problem.

## What the app now does (whatever the model)
`js/voice-core.js`, used by both the app and the accuracy harness:
- **Speech-only segments.** An adaptive energy detector drops silence and splits speech into segments of up to 25 s at natural pauses.
- **Each segment decoded on its own,** language forced to Malay, task forced to transcribe, and output length capped at about 7 tokens per second of audio.
- **Repeat guard.** `no_repeat_ngram_size = 4` during decoding. Any phrase that still repeats 3 or more times back-to-back is collapsed to one copy.
- **Loop detection with an honest marker.** If more than 40 % of a segment is repetition, it is retried once with a repetition penalty. If it still loops, the app inserts `[unclear audio 01:20-01:45]` rather than the loop, so the clinician knows something was said there.
- **Silence filler dropped** ("Terima kasih kerana menonton", "Sarikata oleh…").
- Everything inserted goes under `[Transcribed: verify before filing]`. Patient recordings need the consent tick, and the consent line is added to the note.

## Options compared
| Option | Malay accuracy | Patient privacy | Phone feasible | Verdict |
|---|---|---|---|---|
| Whisper small + guarded pipeline | To be measured | On device | Yes (~250 MB download) | Baseline |
| **Malaysian Whisper small** (mesolitica fine-tune on Malaysian speech, converted to ONNX) | Expected best for its size; to be measured | On device | Yes (~250 MB) | **Likely pick if it measures well** |
| Whisper large-v3-turbo (q4/q8) | Better than small in Malay | On device | PC/laptop only (~600 MB+; slow without WebGPU) | PC fallback |
| Malaysian Whisper medium / large-v3-turbo fine-tunes | Likely best | On device | No (0.8–1.6 GB) | Only for a ward PC |
| Cloud STT with ms-MY (Google, Azure, AWS, ElevenLabs) | Good | **Audio leaves the device**: breaks the spec's anti-goal; needs hospital approval and a data-processing agreement | Yes | Rejected for now |
| Server in the hospital running a large model | Best | Stays in the hospital, but needs a server, IT approval and upkeep | Yes | Not now; revisit if on-device fails |

## Results on the BM test recording
_Pending: needs the recording and Hugging Face access from the test environment. Produced by `tools/voice-eval/eval.mjs`._

## How to rerun
```
cd tools/voice-eval && npm install
./convert.sh mesolitica/malaysian-whisper-small models/malaysian-whisper-small   # once
node eval.mjs --audio <recording> --ref <reference.txt> \
  --models whisper-small,malaysian-whisper-small,whisper-large-v3-turbo --out run.results.json
```
Use only mock role-plays. Do not run this on real patient audio.
