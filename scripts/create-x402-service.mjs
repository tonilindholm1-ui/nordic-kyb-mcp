import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");

const SHARED_METRICS_KV_ID = "f71e783883bf420bbf5620eb22895bf9";
const DEFAULT_RECIPIENT = "0xe4E0E6f6fa7a69A9aa4977E8D579f122fFe5Ba3d";

export function buildServiceScaffold({ id, subdomain, title, description, iconFile }) {
  if (!/^[a-z0-9-]+$/.test(id)) {
    throw new Error(`Invalid --id "${id}": must match ^[a-z0-9-]+$`);
  }
  if (!/^[a-z0-9-]+$/.test(subdomain)) {
    throw new Error(`Invalid --subdomain "${subdomain}": must match ^[a-z0-9-]+$`);
  }
  const cleanTitle = title || `Heimo Studio — ${id}`;
  const cleanDesc = description || `${cleanTitle} (x402 Base USDC & Streamable HTTP MCP)`;
  const icon = iconFile || `${id}.png`;

  const packageJson = {
    name: `@jarvis-marketplace/${id}`,
    version: "0.1.0",
    private: true,
    type: "module",
    scripts: {
      typecheck: "tsc --noEmit",
      build: `tsc && node ../../scripts/build-worker-generic.mjs ${id}`,
      dev: "wrangler dev"
    },
    dependencies: {
      "@jarvis-marketplace/mcp-kit": "*",
      zod: "^3.24.1"
    }
  };

  const tsconfigJson = {
    extends: "../../tsconfig.base.json",
    compilerOptions: {
      rootDir: "src",
      outDir: "dist"
    },
    include: ["src/**/*.ts"]
  };

  const wranglerToml = `name = "${id}"
main = "dist/worker.js"
compatibility_date = "2026-11-01"
compatibility_flags = ["nodejs_compat"]
workers_dev = true

routes = [
  { pattern = "${subdomain}.heimostudio.com", custom_domain = true }
]

[vars]
X402_ENABLED = "true"
X402_NETWORK = "base"
X402_FACILITATOR_URL = "https://facilitator.payai.network"
X402_RECIPIENT_ADDRESS = "${DEFAULT_RECIPIENT}"

[observability]
enabled = true
head_sampling_rate = 1

[[kv_namespaces]]
binding = "METRICS_KV"
id = "${SHARED_METRICS_KV_ID}"
`;

  const serverJson = {
    $schema: "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json",
    name: `io.github.tonilindholm1-ui/${id}`,
    title: cleanTitle,
    version: "0.1.0",
    description: cleanDesc,
    websiteUrl: `https://${subdomain}.heimostudio.com/`,
    icons: [
      {
        src: `https://raw.githubusercontent.com/tonilindholm1-ui/nordic-kyb-mcp/main/public-assets/icons/${icon}`,
        mimeType: "image/png"
      }
    ],
    remotes: [
      {
        type: "streamable-http",
        url: `https://${subdomain}.heimostudio.com/mcp`
      }
    ],
    repository: {
      url: "https://github.com/tonilindholm1-ui/nordic-kyb-mcp",
      source: "github"
    }
  };

  const mcpServerTs = `import { type FactoryToolDefinition } from "@jarvis-marketplace/mcp-kit";

export const SERVICE_TOOLS: readonly FactoryToolDefinition[] = [
  {
    name: "ping_service",
    description: "Free ($0.00) health and schema check for ${id}.",
    priceUsd: 0,
    jsonSchema: {
      type: "object",
      properties: {
        echo: { type: "string", description: "Optional echo string to return." }
      }
    },
    exampleInput: { echo: "ok" },
    exampleOutput: { ok: true, service: "${id}", echo: "ok" },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false
    }
  }
];
`;

  const entryWorkerTs = `import { createMcpX402WorkerHandler } from "@jarvis-marketplace/mcp-kit";
import { SERVICE_TOOLS } from "./mcp/server.js";

export const SERVICE_VERSION = "0.1.0";

export const handleWorkerRequest = createMcpX402WorkerHandler({
  meta: {
    serviceId: "${id}",
    serviceName: ${JSON.stringify(cleanTitle)},
    version: SERVICE_VERSION,
    provider: "Heimo Studio (Nordic Verify)",
    description: ${JSON.stringify(cleanDesc)},
    tags: ["heimo-studio", "mcp", "x402"],
    apifyUrl: "https://apify.com/nordic-verify",
    freeWebToolUrl: "https://${subdomain}.heimostudio.com/"
  },
  tools: SERVICE_TOOLS,
  executeTool: async ({ toolName, args }) => {
    if (toolName === "ping_service") {
      return {
        ok: true,
        billable: false,
        payload: { ok: true, service: "${id}", echo: typeof args.echo === "string" ? args.echo : "ok" }
      };
    }
    return {
      ok: false,
      billable: false,
      payload: { ok: false, error: { code: "UNKNOWN_TOOL", message: \`Unknown tool: \${toolName}\` } }
    };
  }
});

export default {
  fetch: handleWorkerRequest
};
`;

  const testTs = `import { describe, expect, it } from "vitest";
import { handleWorkerRequest } from "../src/entry-worker.js";

describe("${id}", () => {
  it("serves /health and /mcp tools/list", async () => {
    const health = await handleWorkerRequest(new Request("https://${subdomain}.heimostudio.com/health"));
    expect(health.status).toBe(200);
    const body = await health.json();
    expect(body.service).toBe("${id}");

    const listRes = await handleWorkerRequest(
      new Request("https://${subdomain}.heimostudio.com/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })
      })
    );
    expect(listRes.status).toBe(200);
    const listJson = await listRes.json();
    expect(listJson.result.tools[0].annotations.readOnlyHint).toBe(true);
  });
});
`;

  const readmeMd = `# ${cleanTitle}

${cleanDesc}

- **MCP Endpoint:** \`https://${subdomain}.heimostudio.com/mcp\`
- **x402 Manifest:** \`https://${subdomain}.heimostudio.com/.well-known/x402\`
- **OpenAPI 3.1:** \`https://${subdomain}.heimostudio.com/openapi.json\`
- **Reliability Index:** \`https://${subdomain}.heimostudio.com/reliability/index\`
`;

  return {
    "package.json": `${JSON.stringify(packageJson, null, 2)}\n`,
    "tsconfig.json": `${JSON.stringify(tsconfigJson, null, 2)}\n`,
    "wrangler.toml": wranglerToml,
    "server.json": `${JSON.stringify(serverJson, null, 2)}\n`,
    "src/mcp/server.ts": mcpServerTs,
    "src/entry-worker.ts": entryWorkerTs,
    [`tests/${id}.test.ts`]: testTs,
    "README.md": readmeMd
  };
}

function getArg(args, flag, fallback) {
  const i = args.indexOf(flag);
  if (i === -1 || i + 1 >= args.length) return fallback;
  return args[i + 1];
}

function main() {
  const args = process.argv.slice(2);
  const id = getArg(args, "--id");
  const subdomain = getArg(args, "--subdomain", id);
  const title = getArg(args, "--title");
  const description = getArg(args, "--description");
  const iconFile = getArg(args, "--icon");
  const dryRun = args.includes("--dry-run");
  const outDir = resolve(root, getArg(args, "--out-dir", `servers/${id ?? ""}`));

  if (!id) {
    throw new Error(
      "Usage: node scripts/create-x402-service.mjs --id <slug> [--subdomain <sub>] [--title \"...\"] [--dry-run]"
    );
  }

  const files = buildServiceScaffold({ id, subdomain, title, description, iconFile });
  if (dryRun) {
    console.log(JSON.stringify({ mode: "dry-run", outDir, files: Object.keys(files) }, null, 2));
    return;
  }

  if (existsSync(outDir)) {
    throw new Error(`Target directory already exists: ${outDir}`);
  }

  for (const [relPath, content] of Object.entries(files)) {
    const absPath = resolve(outDir, relPath);
    mkdirSync(dirname(absPath), { recursive: true });
    writeFileSync(absPath, content, "utf8");
  }

  console.log(JSON.stringify({ mode: "created", outDir, files: Object.keys(files) }, null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
