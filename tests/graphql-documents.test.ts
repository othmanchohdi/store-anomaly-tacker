import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { gql, normalizeGraphqlDocument } from "../app/services/gql.server";

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

describe("GraphQL documents", () => {
  it("never put an operation on the same line as the #graphql tag", () => {
    // The tag is a GraphQL comment, so a one-line document sends nothing at all.
    const offenders = sourceFiles(join(__dirname, "..", "app")).flatMap((file) =>
      readFileSync(file, "utf8")
        .split("\n")
        .map((line, i) => ({ line, i }))
        .filter(({ line }) => /`\s*#graphql[ \t]+\S/.test(line))
        .map(({ i }) => `${file}:${i + 1}`),
    );
    expect(offenders).toEqual([]);
  });

  it("moves an operation written after the tag onto its own line", () => {
    expect(normalizeGraphqlDocument("#graphql query A { shop { id } }")).toBe("#graphql\nquery A { shop { id } }");
    expect(normalizeGraphqlDocument("  #graphql\n  query A { shop { id } }")).toBe("  #graphql\n  query A { shop { id } }");
    expect(normalizeGraphqlDocument("query A { shop { id } }")).toBe("query A { shop { id } }");
  });

  it("sends the normalized document to Shopify", async () => {
    const sent: string[] = [];
    const admin = {
      graphql: async (query: string) => {
        sent.push(query);
        return new Response(JSON.stringify({ data: { webPixel: { id: "gid://shopify/WebPixel/1" } } }));
      },
    } as any;
    const data: any = await gql(admin, "#graphql query AnomalyPixel { webPixel { id } }");
    expect(data.webPixel.id).toBe("gid://shopify/WebPixel/1");
    expect(sent[0]).toBe("#graphql\nquery AnomalyPixel { webPixel { id } }");
  });
});
