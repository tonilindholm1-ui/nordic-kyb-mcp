import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(here, "../../..");

interface N8nNode {
  id: string;
  name: string;
  type: string;
  parameters?: Record<string, unknown>;
}

interface N8nConnectionTarget {
  node: string;
  type: string;
  index: number;
}

interface N8nWorkflow {
  name: string;
  nodes: N8nNode[];
  connections: Record<string, Record<string, N8nConnectionTarget[][]>>;
}

describe("Channels Pack: n8n v2 Template + Agensi SKILL.md", () => {
  const n8nPath = resolve(rootDir, "templates/n8n/peppol-norway-onboarding-3branch.json");
  const readmePath = resolve(rootDir, "templates/n8n/README.md");
  const skillPath = resolve(rootDir, "templates/agensi/eu-nordic-supplier-preflight/SKILL.md");

  it("validates n8n Creator v2 workflow structure, sticky notes, built-in nodes, and connections", () => {
    const raw = readFileSync(n8nPath, "utf8");
    expect(raw.toLowerCase()).not.toContain("workers.dev");
    expect(raw.toLowerCase()).not.toContain("olefix");

    const wf = JSON.parse(raw) as N8nWorkflow;
    expect(Array.isArray(wf.nodes)).toBe(true);
    expect(wf.nodes.length).toBeGreaterThanOrEqual(14);

    const stickyNotes = wf.nodes.filter((n) => n.type === "n8n-nodes-base.stickyNote");
    expect(stickyNotes.length).toBeGreaterThanOrEqual(3);

    // Ensure all nodes are built-in n8n-nodes-base.* nodes
    for (const node of wf.nodes) {
      expect(node.type.startsWith("n8n-nodes-base.")).toBe(true);
    }

    // Ensure dual triggers exist
    expect(wf.nodes.some((n) => n.type === "n8n-nodes-base.webhook")).toBe(true);
    expect(wf.nodes.some((n) => n.type === "n8n-nodes-base.manualTrigger")).toBe(true);

    // Ensure every connection source and target references an existing node name
    const nodeNames = new Set(wf.nodes.map((n) => n.name));
    for (const [sourceName, outputs] of Object.entries(wf.connections)) {
      expect(nodeNames.has(sourceName)).toBe(true);
      for (const branches of Object.values(outputs)) {
        for (const targets of branches) {
          for (const target of targets) {
            expect(nodeNames.has(target.node)).toBe(true);
          }
        }
      }
    }
  });

  it("validates n8n README.md has Creator listing and no legacy domains", () => {
    const readme = readFileSync(readmePath, "utf8");
    expect(readme.toLowerCase()).not.toContain("workers.dev");
    expect(readme.toLowerCase()).not.toContain("olefix");
    expect(readme).toContain("peppol-norway-onboarding-3branch.json");
    expect(readme).toContain("### Title");
    expect(readme).toContain("### Summary");
    expect(readme).toContain("### Setup");
  });

  it("validates Agensi flagship SKILL.md frontmatter, all 4 heimostudio.com endpoints, and no legacy domains", () => {
    const skill = readFileSync(skillPath, "utf8");
    expect(skill.toLowerCase()).not.toContain("workers.dev");
    expect(skill.toLowerCase()).not.toContain("olefix");

    // YAML frontmatter checks
    expect(skill.startsWith("---\n")).toBe(true);
    expect(skill).toContain('version: "1.0.0"');
    expect(skill).toContain('author: "Heimo Studio"');
    expect(skill).toContain('homepage: "https://heimostudio.com"');
    expect(skill).toContain('support: "support@heimostudio.com"');
    expect(skill).toContain("eip155:8453");

    // All 4 *.heimostudio.com endpoints
    expect(skill).toContain("https://peppol.heimostudio.com");
    expect(skill).toContain("https://kyb.heimostudio.com");
    expect(skill).toContain("https://vat.heimostudio.com");
    expect(skill).toContain("https://eudr.heimostudio.com");
  });
});
