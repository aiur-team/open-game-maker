import { ImportRunId } from '@ogm/contracts';
import { z } from 'zod';

import { parseValue } from '../app/validate.js';

const params = z.object({ id: ImportRunId });

export function importId(id: string): ImportRunId {
  return parseValue(params, { id }, 422).id;
}
