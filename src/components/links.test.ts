import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

describe("links", () => {
  it("every page uses the app's Link (no prefetch storms), never next/link directly", () => {
    const bad = (readdirSync("src", { recursive: true }) as string[])
      .filter((f) => /\.tsx?$/.test(f) && !/components[\\/](Link\.tsx|links\.test\.ts)$/.test(f))
      .filter((f) => /from ["']next\/link["']/.test(readFileSync(join("src", f), "utf8")));
    expect(bad).toEqual([]);
  });
});
