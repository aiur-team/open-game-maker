globalThis.onmessage = ({ data }) => {
  postMessage(data instanceof Map ? data.get('value') * 2 : null);
};
