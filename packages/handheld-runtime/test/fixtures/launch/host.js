globalThis.hostData = fetch('data.json').then((result) => result.json());
if (ogm.entry) {
  fetch(ogm.entry)
    .then((response) => {
      if (!response.ok) throw new Error('host could not read the entry');
      return response.text();
    })
    .then((source) => (0, eval)(source));
}
