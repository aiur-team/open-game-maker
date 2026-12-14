import { readFile, writeFile } from 'node:fs/promises';

const [profile, destination] = process.argv.slice(2);
if (!profile || !destination) throw new Error('usage: heap-profile-summary.mjs PROFILE DESTINATION');
const { head } = JSON.parse(await readFile(profile, 'utf8'));
const frame = ({ callFrame: { functionName, url, lineNumber, columnNumber } }) =>
  `${functionName || '(anonymous)'} ${url}:${lineNumber + 1}:${columnNumber + 1}`;
const sites = [];
let liveBytes = 0;
const visit = (node, stack) => {
  const path = [frame(node), ...stack];
  liveBytes += node.selfSize;
  if (node.selfSize > 0) sites.push({ liveBytes: node.selfSize, stack: path.slice(0, 12) });
  for (const child of node.children) visit(child, path);
};
visit(head, []);
sites.sort((a, b) => b.liveBytes - a.liveBytes);
await writeFile(destination, `${JSON.stringify({ liveBytes, sites: sites.slice(0, 30) }, null, 2)}\n`, {
  mode: 0o600,
});
