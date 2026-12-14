globalThis.state = {};
(async () => {
  const result = await fetch('fetch-data.json');
  state.status = result.status;
  state.data = await result.json();
  state.textMatches = JSON.parse(await result.text()).label === state.data.label;
  state.firstByte = new Uint8Array(await result.arrayBuffer())[0];
  const missing = await fetch('missing.json');
  state.missing = [missing.ok, missing.status];
  try {
    await fetch('../x');
  } catch (error) {
    state.denied = `${error.name}: ${error.message}`;
  }
})();
