import { buildCdpAuthHeaders, CDP_FACILITATOR_URL } from "../packages/mcp-kit/dist/index.js";

const apiKeyId = process.env.CDP_API_KEY_ID?.trim();
const apiKeySecret = process.env.CDP_API_KEY_SECRET?.trim();

if (!apiKeyId || !apiKeySecret) {
  console.error("ERROR: Set CDP_API_KEY_ID and CDP_API_KEY_SECRET environment variables first.");
  process.exit(1);
}

const facilitatorUrl = process.env.X402_CDP_FACILITATOR_URL?.trim() || CDP_FACILITATOR_URL;

async function main() {
  const headers = await buildCdpAuthHeaders({
    credentials: { apiKeyId, apiKeySecret },
    facilitatorUrl,
    method: "GET",
    operationPath: "/supported"
  });

  const targetUrl = `${facilitatorUrl.replace(/\/+$/, "")}/supported`;
  const res = await fetch(targetUrl, { method: "GET", headers });
  if (!res.ok) {
    const body = (await res.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 200);
    console.error(`CDP_AUTH_FAILED HTTP ${res.status}: ${body}`);
    process.exit(1);
  }

  const data = await res.json();
  const kinds = Array.isArray(data?.kinds) ? data.kinds.length : 0;
  console.log(`CDP_AUTH_OK (status=${res.status}, supportedKinds=${kinds})`);
}

main().catch((err) => {
  console.error("CDP_AUTH_ERROR:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
