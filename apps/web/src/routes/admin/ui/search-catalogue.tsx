import { useState } from 'react';

import { CatalogueSearch } from '../../../components/glass';

export function CatalogueSearchDemo() {
  const [query, setQuery] = useState('Serif');
  return <CatalogueSearch value={query} onChange={setQuery} clearLabel="Clear font search" />;
}
