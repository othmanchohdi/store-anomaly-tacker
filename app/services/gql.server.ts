import type { AdminGraphql } from "../shopify.server";

/** Run an Admin GraphQL call, retrying when Shopify throttles. */
export async function gql<T = any>(
  admin: AdminGraphql,
  query: string,
  variables?: Record<string, unknown>,
  attempts = 4,
): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await admin.graphql(query, variables ? { variables } : undefined);
      const json = (await res.json()) as { data?: T; errors?: { message: string; extensions?: { code?: string } }[] };
      const throttled = json.errors?.some((e) => e.extensions?.code === "THROTTLED");
      if (throttled) {
        await sleep(1000 * (i + 1));
        continue;
      }
      if (json.errors?.length) throw new Error(json.errors.map((e) => e.message).join("; "));
      return json.data as T;
    } catch (err) {
      lastErr = err;
      const msg = String((err as Error)?.message ?? err);
      if (!/throttl|429|5\d\d/i.test(msg)) throw err;
      await sleep(1000 * (i + 1));
    }
  }
  throw lastErr ?? new Error("GraphQL request failed");
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
