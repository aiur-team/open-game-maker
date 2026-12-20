import { createContext } from 'react';
import type { useScopeSession } from './useScopeSession';

export const ScopeSessionContext = createContext<ReturnType<typeof useScopeSession> | undefined>(undefined);
