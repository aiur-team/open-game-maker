#!/usr/bin/env node
// Audit an exported room inventory, not a renderer's scene or collision graph.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function checkDressing(data) {
  if (!Array.isArray(data?.rooms) || !data.rooms.length) throw new Error('rooms must be a non-empty array');
  const findings = [];
  for (const room of data.rooms) {
    if (typeof room.id !== 'string' || !room.id || typeof room.purpose !== 'string' || !room.purpose.trim() || !Number.isFinite(room.floorCells) || room.floorCells <= 0 || !Array.isArray(room.props)) throw new Error('each room needs id, purpose, positive floorCells and props');
    const ids = new Set();
    for (const p of room.props) {
      if (typeof p.id !== 'string' || !p.id || ids.has(p.id) || !Number.isFinite(p.x) || !Number.isFinite(p.y) || !['hero', 'clutter', 'set'].includes(p.role) || typeof p.reason !== 'string' || !p.reason.trim()) throw new Error(`${room.id}: each prop needs a unique id, x, y, role and reason`);
      ids.add(p.id);
      if (p.role === 'set' && (typeof p.assembly !== 'string' || !p.assembly.trim() || !Array.isArray(p.links) || !p.links.every(link => typeof link === 'string') || !Array.isArray(p.ends) || !p.ends.every(end => typeof end === 'string' && end.trim()) || typeof p.complete !== 'boolean')) throw new Error(`${room.id}/${p.id}: set piece requires assembly, links, ends and complete`);
    }
    const cap = room.floorCells <= 36 ? 4 : room.floorCells <= 100 ? 8 : 12;
    const pieces = room.props.filter(p => p.role === 'set');
    const assemblies = new Set(pieces.map(p => p.assembly));
    const heroes = room.props.filter(p => p.role === 'hero').length + assemblies.size;
    if (room.props.length > cap) findings.push(`${room.id}: density ${room.props.length}/${cap} props (${room.floorCells} floor cells)`);
    if (heroes > (room.floorCells <= 36 ? 1 : room.floorCells <= 100 ? 2 : 3)) findings.push(`${room.id}: ${heroes} hero/set pieces exceed room budget`);
    const isolated = room.props.filter(p => !room.props.some(q => q !== p && Math.hypot(q.x - p.x, q.y - p.y) <= 2));
    if (isolated.length) findings.push(`${room.id}: ${isolated.length} isolated props: ${isolated.map(p => p.id).join(', ')}`);
    for (const assembly of assemblies) {
      const members = pieces.filter(p => p.assembly === assembly);
      const byId = new Map(members.map(p => [p.id, p]));
      const visited = new Set();
      const visit = id => { if (visited.has(id)) return; visited.add(id); for (const next of byId.get(id).links) if (byId.has(next)) visit(next); };
      visit(members[0].id);
      const invalidLinks = members.some(p => p.links.some(id => !byId.has(id) || id === p.id || !byId.get(id).links.includes(p.id) || Math.hypot(p.x - byId.get(id).x, p.y - byId.get(id).y) > 2));
      if (members.some(p => !p.complete) || invalidLinks || visited.size !== members.length || new Set(members.flatMap(p => p.ends)).size < 2) findings.push(`${room.id}/${assembly}: incomplete or disconnected set assembly`);
    }
  }
  return findings;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw new Error('usage: node check-dressing.mjs <room-inventory.json>');
    const findings = checkDressing(JSON.parse(readFileSync(process.argv[2], 'utf8')));
    console.log(findings.length ? findings.join('\n') : 'Room dressing: no findings');
    process.exitCode = findings.length ? 1 : 0;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
