# Safari's engine for `gm qa inputs` on another computer (docs/reference/input-check.md). The version is the workspace's
# own Playwright: a client of another one is refused, and then plays with its own browser.
FROM mcr.microsoft.com/playwright:v1.64.1-noble
RUN npm install --global playwright@1.64.1
# As packages/gm-verify/src/browser.ts starts it: pages painted by the CPU, no sound.
ENV WEBKIT_SKIA_ENABLE_CPU_RENDERING=1 PULSE_SERVER=unix:/nonexistent PIPEWIRE_REMOTE=none
USER pwuser
CMD ["sh", "-c", "exec playwright run-server --host 0.0.0.0 --port 9323 --max-clients 1 --path \"$OGM_WEBKIT_PATH\""]
