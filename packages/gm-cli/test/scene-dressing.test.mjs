import { describe, expect, it } from 'vitest';
import { checkDressing } from '../../../skills/gm-level-design/scripts/check-dressing.mjs';

const prop = (id, x, role = 'clutter') => ({ id, x, y: 0, role, reason: 'storage' });
const room = (props) => ({ rooms: [{ id: 'store', purpose: 'storage', floorCells: 36, props }] });

describe('room dressing audit', () => {
  it('accepts a small grouped room', () => {
    expect(checkDressing(room([prop('shelf', 0, 'hero'), prop('box', 1), prop('bag', 2)]))).toEqual([]);
  });
  it('reports excessive density, isolated props and incomplete set pieces', () => {
    const findings = checkDressing(
      room([
        prop('shelf', 0, 'hero'),
        prop('box', 1),
        prop('bag', 2),
        prop('pot', 3),
        { ...prop('rail', 10, 'set'), assembly: 'track', links: [], ends: ['wall'], complete: false },
      ]),
    );
    expect(findings.join('\n')).toMatch(/density 5\/4/);
    expect(findings.join('\n')).toMatch(/isolated props: rail/);
    expect(findings.join('\n')).toMatch(/track: incomplete/);
  });
  it('counts connected set assemblies once and catches disconnected fragments', () => {
    const a = { ...prop('a', 0, 'set'), assembly: 'track', links: ['b'], ends: ['mine'], complete: true };
    const b = { ...prop('b', 1, 'set'), assembly: 'track', links: ['a'], ends: ['exit'], complete: true };
    expect(checkDressing(room([a, b]))).toEqual([]);
    expect(checkDressing(room([a, { ...b, links: [] }])).join('\n')).toMatch(/disconnected set assembly/);
    expect(checkDressing(room([{ ...a, links: [] }])).join('\n')).toMatch(/incomplete or disconnected/);
    expect(checkDressing(room([a, { ...b, x: 8 }])).join('\n')).toMatch(/disconnected set assembly/);
  });
  it('fails closed when inventory or set completeness is missing', () => {
    expect(() => checkDressing({ rooms: [] })).toThrow();
    expect(() => checkDressing(room([prop('rail', 0, 'set')]))).toThrow();
  });
});
