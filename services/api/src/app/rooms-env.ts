// Rooms names of the API env (#3309): where the API reaches rooms, and where clients do.
export const roomsEnvSpec = {
  OGM_ROOMS_INTERNAL_URL: { kind: 'url' },
  OGM_ROOMS_INTERNAL_SECRET: { kind: 'secret' },
  // Unset: grants keep the Funnel route <OGM_PUBLIC_ORIGIN>/ws/rooms.
  OGM_ROOMS_PUBLIC_URL: { kind: 'url', required: false },
} as const;

export function roomsConfig(env: {
  OGM_ROOMS_INTERNAL_URL: string;
  OGM_ROOMS_INTERNAL_SECRET: string;
  OGM_ROOMS_PUBLIC_URL?: string;
}) {
  return {
    roomsInternalUrl: env.OGM_ROOMS_INTERNAL_URL,
    roomsInternalSecret: env.OGM_ROOMS_INTERNAL_SECRET,
    roomsPublicUrl: env.OGM_ROOMS_PUBLIC_URL,
  };
}
