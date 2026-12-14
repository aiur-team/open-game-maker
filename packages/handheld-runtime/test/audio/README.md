# Handheld audio fixtures

Generate these original mono MP3 files from `packages/handheld-runtime` with ffmpeg. Tests use the committed files and stage the untagged and three-minute variants at runtime.

```sh
ffmpeg -f lavfi -i 'sine=frequency=440:sample_rate=22050:duration=10' \
  -af volume=2 -ac 1 -c:a libmp3lame -b:a 64k test/audio/tone-10s.mp3
ffmpeg -f lavfi -i 'sine=frequency=880:sample_rate=22050:duration=0.2' \
  -af 'volume=2,afade=t=out:st=0.16:d=0.04' -ac 1 -c:a libmp3lame -b:a 64k test/audio/blip.mp3
ffmpeg -f lavfi -i 'sine=frequency=440:sample_rate=22050:duration=2' \
  -c:a libmp3lame -threads 1 -b:a 16k test/audio/tone-16k.mp3
```

The audio mix golden is the two-second dump from `test/fixtures/audio-mix.js`. It combines four scheduled sound effects, music ducking and a crossfade. The CTest comparison validates the WAV shape and allows one sample unit of difference.
