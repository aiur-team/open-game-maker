/**
 * A query built and compiled once per database, then only run: building one costs far more than a lookup by id, which
 * a list repeats for every game (#5091). `build` ends in `.prepare()`; what differs per call is a `sql.placeholder`.
 */
export function prepared<Database extends object, Query>(
  build: (database: Database) => Query,
): (database: Database) => Query {
  const ready = new WeakMap<Database, Query>();
  return (database) => {
    const known = ready.get(database);
    if (known !== undefined) return known;
    const query = build(database);
    ready.set(database, query);
    return query;
  };
}
