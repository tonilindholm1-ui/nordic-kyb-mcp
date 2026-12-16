import { describe, expect, it } from "vitest";
import { handleWorkerRequest as handleKybRequest } from "../../../servers/nordic-kyb-mcp/src/entry-worker.js";
import { handleWorkerRequest as handleVatRequest } from "../../../servers/nordic-vat-einvoice-mcp/src/entry-worker.js";
import { handleWorkerRequest as handlePeppolRequest } from "../../../servers/global-peppol-einvoice-mcp/src/entry-worker.js";
import { handleWorkerRequest as handleEudrRequest } from "../../../servers/eudr-compliance-mcp/src/entry-worker.js";

describe("All 4 Workers CORS OPTIONS 204 preflight", () => {
  const workers = [
    { name: "nordic-kyb-mcp", handler: handleKybRequest },
    { name: "nordic-vat-einvoice-mcp", handler: handleVatRequest },
    { name: "global-peppol-einvoice-mcp", handler: handlePeppolRequest },
    { name: "eudr-compliance-mcp", handler: handleEudrRequest }
  ] as const;

  for (const w of workers) {
    it(`${w.name} returns HTTP 204 with empty body and CORS headers on OPTIONS /mcp`, async () => {
      const req = new Request("https://example.heimostudio.com/mcp", {
        method: "OPTIONS",
        headers: {
          Origin: "https://client.example",
          "Access-Control-Request-Method": "POST"
        }
      });
      const res = await w.handler(req);
      expect(res.status).toBe(204);
      expect(await res.text()).toBe("");
      expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
      expect(res.headers.get("Access-Control-Allow-Methods")).toContain("OPTIONS");
    });
  }
});
