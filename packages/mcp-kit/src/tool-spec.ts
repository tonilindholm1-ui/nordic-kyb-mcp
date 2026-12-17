import type { X402GatewayServiceMeta, X402GatewayToolSpec } from "./payments/x402-gateway.js";

export const DEFAULT_HEIMO_ICON_URL = "https://heimostudio.com/icon.svg";

export interface CanonicalServiceMeta extends X402GatewayServiceMeta {
  iconUrl: string;
}

export interface CanonicalToolAnnotations {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
}

export interface CanonicalToolSpec extends X402GatewayToolSpec {
  outputSchema: Record<string, unknown>;
  exampleOutput: Record<string, unknown>;
  negativeExampleOutput: Record<string, unknown>;
  errorExampleOutput: Record<string, unknown>;
  priceVersion: string;
  annotations: CanonicalToolAnnotations;
  serviceMeta: CanonicalServiceMeta;
}

/**
 * Convert a CanonicalToolSpec into an X402GatewayToolSpec so OpenAPI,
 * MCP tools/list (outputSchema + annotations), Bazaar (output.schema +
 * realistic output.example), llms.txt, and agent-card.json all derive
 * from one source of truth.
 */
export function toGatewayToolSpec(spec: CanonicalToolSpec): X402GatewayToolSpec {
  return {
    name: spec.name,
    description: spec.description,
    priceUsd: spec.priceUsd,
    jsonSchema: spec.jsonSchema,
    outputSchema: spec.outputSchema,
    exampleInput: spec.exampleInput,
    exampleOutput: spec.exampleOutput,
    tags: spec.tags ?? spec.serviceMeta.tags,
    annotations: spec.annotations
  };
}

export function toGatewayToolSpecs(specs: readonly CanonicalToolSpec[]): X402GatewayToolSpec[] {
  return specs.map(toGatewayToolSpec);
}
