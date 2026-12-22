/** Stands in for the Worker to show which requests start it: those count against the free plan's daily limit. */
export default { fetch: () => new Response('the Worker ran', { status: 418 }) };
