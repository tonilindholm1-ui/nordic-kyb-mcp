import { readdirSync, readFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const serversRoot = resolve(here, "../../../servers");

const ALLOWED_ICON_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/svg+xml",
  "image/webp"
]);

const NAME_PATTERN = /^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/;

describe("MCP Registry server.json manifests (2025-12-11 schema)", () => {
  const manifestPaths = readdirSync(serversRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(serversRoot, entry.name, "server.json"))
    .filter((p) => existsSync(p));

  it("finds all 5 MCP server.json manifests", () => {
    expect(manifestPaths.length).toBe(5);
  });

  it.each(manifestPaths)("validates %s against MCP Registry constraints", (manifestPath) => {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, unknown>;

    for (const key of [
      "$schema",
      "name",
      "title",
      "version",
      "description",
      "websiteUrl",
      "icons",
      "remotes",
      "repository"
    ]) {
      expect(manifest[key], `${manifestPath} missing ${key}`).toBeDefined();
    }

    const name = String(manifest.name);
    expect(name.length).toBeGreaterThanOrEqual(3);
    expect(name.length).toBeLessThanOrEqual(200);
    expect(NAME_PATTERN.test(name), `${manifestPath} invalid name: ${name}`).toBe(true);

    const title = String(manifest.title);
    expect(title.length).toBeGreaterThanOrEqual(1);
    expect(title.length, `${manifestPath} title exceeds 100 chars`).toBeLessThanOrEqual(100);

    const description = String(manifest.description);
    expect(description.length).toBeGreaterThanOrEqual(1);
    expect(description.length, `${manifestPath} description exceeds 100 chars`).toBeLessThanOrEqual(100);

    expect(String(manifest.websiteUrl)).toMatch(/^https:\/\//);

    const icons = manifest.icons as Array<{ src?: string; mimeType?: string }>;
    expect(Array.isArray(icons) && icons.length > 0).toBe(true);
    for (const icon of icons) {
      expect(String(icon.src)).toMatch(/^https:\/\//);
      expect(ALLOWED_ICON_MIME_TYPES.has(String(icon.mimeType))).toBe(true);
    }

    const remotes = manifest.remotes as Array<{ type?: string; url?: string }>;
    expect(Array.isArray(remotes) && remotes.length > 0).toBe(true);
    for (const remote of remotes) {
      expect(remote.type).toBe("streamable-http");
      expect(String(remote.url)).toMatch(/^https:\/\/[a-z0-9-]+\.heimostudio\.com\/mcp$/);
    }
  });
});
