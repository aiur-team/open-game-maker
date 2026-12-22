import { inject } from 'vitest';

// Only the path: importing the database package here would cost every file that never opens one.
// eslint-disable-next-line no-restricted-properties
process.env.OGM_TEST_MIGRATED_DB = inject('migratedDbFile');
