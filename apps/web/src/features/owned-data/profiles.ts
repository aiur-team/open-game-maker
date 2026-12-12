import type { OwnedDataDeclaration } from '@ogm/contracts/game';

/** Local import requirements. A profile carries no authorization to send data to a build. */
export const rct2OwnedData: OwnedDataDeclaration = {
  id: 'rct2',
  title: 'RollerCoaster Tycoon 2',
  accepts: ['zip', 'folder'],
  detect: [{ path: 'Data/g1.dat' }],
  mount: '/RCT',
};
