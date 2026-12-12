# Miyoo Mini Flip bring-up

## Summary

Physical-device evidence is pending. The ARM replay checks the packaged app, raw button capture, the lid procedure, both benchmark verdicts and report export. Its results cannot calibrate the Flip.

## Run on the Flip

1. Charge the Flip to at least 30%. Keep the installed firmware and connect Wi-Fi if you want to check TLS.
2. Power off, move the microSD card to a reader and extract `ogm-bringup-0.1.0.zip` to the card's top folder. Safely eject the card and reinsert it.
3. Start **OGM Bring-up** from **Apps**. Press Up and Down when prompted before the first orientation card. Take a photo of that card, answer the orientation prompts, press the remaining highlighted buttons, close the lid for three seconds when prompted, and answer the sound question. Leave Power alone during the button check.
4. Let the benchmarks finish. Take a photo of the summary and press a button to exit.
5. Power off and use the card reader to retrieve the latest `OGM/bringup/report-*.json`, its matching `.txt` and `OGM/bringup/sys.txt`. Send these files and both photos to the Executor privately. If the app fails to start or complete, send `OGM/bringup/launch.log`.

## Device evidence

| Section | Source to transcribe |
| --- | --- |
| Device and firmware | `model`, `firmware`, `kernel` |
| Memory | `memory.memAvailableIdleKb` and `memory.memAvailableDuringBenchKb` |
| Display and presenters | Both photos, `fb`, `presenters` and `diagnosticFirstFrameMs` |
| Buttons | `buttons`, including each target, expected code, delivered codes and match |
| Lid | `lid`, including the sensor timeline, closed duration, longest wall gap and power key |
| Audio | `audio`, including actual sink and whether the tone was heard |
| Network and TLS | `net` and the TLS sections of `sys.txt` |
| Bench and calibration | `cpu`, `signMs`, startup evaluation times in `parseMs`, the Player process's first native submission in `playerFirstFrameMs`, and `blobs` by ruleset and CPU level 1–5 |
| Verdict | `verdict` and `blobsVerdict`, with decision reasons |

The 640×480 pass measures 320×240 content presented at 2× and centred on a 752×560 Flip panel. Both display passes include the runtime's full native conversion and present. The Blobs diagnostic runs the pinned rules and CPU spike, with affinity to CPU 1 when enabled on the Flip. It samples the first 360 gameplay ticks for each layout and level, then tries full runs of levels 1–3 within the time limit. It records timings and placement deadlines. A Blobs GO also requires verification of the worker transport.

## Follow-ups after device results

- Validate the returned JSON with `node packages/handheld-runtime/js/bringup/report.ts --check <report.json>` and add the measured values and photos above.
- Copy the device's measured `cpu.msPerWorkUnit` into `perf/budgets.json` when `cpu.clockMHz` is present and at or below 1400 MHz. The diagnostic retains the fastest qualifying sample whose clock readings agree. Record the observed frequency with the calibration evidence and use the confirmed presenter, orientation, OSS and clock results to set the firmware defaults in `pkg/miyoo/run.sh`.
- Send any changed evdev codes to the Mini Flip profile owner and measured memory to the portable standard owner. Record outstanding Player startup, worker transport, sound or TLS checks here.
