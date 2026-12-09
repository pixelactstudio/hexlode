import { describe, expect, it } from "vite-plus/test";

import { HUB_PIPELINE_SLUG_MAX_LENGTH, HUB_PIPELINE_SLUG_PATTERN } from "@hexlode/api-contract/constants";

import { createSlug, randomSlugSuffix, slugifyTitle } from "../slug";

/** The random part of a slug, after its last hyphen. */
function suffixOf(slug: string) {
  return slug.slice(slug.lastIndexOf("-") + 1);
}

describe("slugifyTitle", () => {
  it("keeps lower-case ASCII words joined by hyphens", () => {
    expect(slugifyTitle("  Sharpen & Shrink — for the Web!  ")).toBe("sharpen-shrink-for-the-web");
    expect(slugifyTitle("Crème brûlée")).toBe("creme-brulee");
  });

  it("falls back when nothing usable is left", () => {
    expect(slugifyTitle("画像")).toBe("pipeline");
    expect(slugifyTitle("---")).toBe("pipeline");
  });

  it("cuts long titles without leaving a trailing hyphen", () => {
    const slug = slugifyTitle(`${"a".repeat(47)} b`);
    expect(slug).toBe("a".repeat(47));
  });
});

describe("createSlug", () => {
  it("always matches the slug pattern and length limit", () => {
    for (const title of ["x", "A very long title ".repeat(10), "画像", "Mixed 123 Case"]) {
      const slug = createSlug(title, "public");
      expect(slug).toMatch(HUB_PIPELINE_SLUG_PATTERN);
      expect(slug.length).toBeLessThanOrEqual(HUB_PIPELINE_SLUG_MAX_LENGTH);
    }
  });

  it("gives unlisted pipelines a suffix too long to guess, and public ones a short one", () => {
    const unlisted = createSlug("Shrink for the web", "unlisted");
    expect(unlisted).toMatch(HUB_PIPELINE_SLUG_PATTERN);
    expect(suffixOf(unlisted)).toMatch(/^[abcdefghijkmnpqrstuvwxyz23456789]{12}$/);
    expect(suffixOf(createSlug("Shrink for the web", "public"))).toHaveLength(6);
    const longest = createSlug("A very long title ".repeat(10), "unlisted");
    expect(longest.length).toBeLessThanOrEqual(HUB_PIPELINE_SLUG_MAX_LENGTH);
  });

  it("draws the suffix from the alphabet", () => {
    expect(randomSlugSuffix(() => new Uint8Array([0, 1, 31, 32, 255, 64]))).toBe("ab9a9a");
  });
});
