/** PostgREST returns at most 1000 rows per request; this reads every page. Returns null on any error. */
export async function fetchAllPages<T>(
  build: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>,
  pageSize = 1000
): Promise<T[] | null> {
  const out: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await build(from, from + pageSize - 1);
    if (error || !Array.isArray(data)) return null;
    out.push(...(data as T[]));
    if (data.length < pageSize) break;
  }
  return out;
}
