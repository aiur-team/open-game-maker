import { afterEach } from 'vitest';

import { takeMicrophone } from '../src/microphone.js';

// Starting to listen stops whatever was listening, so a call one test leaves open would otherwise end during the next.
afterEach(() => takeMicrophone(() => {}));
