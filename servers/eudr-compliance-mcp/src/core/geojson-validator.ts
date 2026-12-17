import type { EudrCommodity } from "./annex1-cn.js";

const EARTH_RADIUS_M = 6_378_137;
const DEG_TO_RAD = Math.PI / 180;

export const MAX_GEOJSON_CHARS = 2_000_000;
export const MAX_GEOJSON_FEATURES = 500;
export const MAX_GEOJSON_VERTICES = 15_000;

export type GeoJsonTechnicalStatus = "GEOMETRY_VALID" | "NEEDS_DATA" | "INVALID";

export interface GeoJsonIssue {
  featureIndex: number;
  field: string;
  code: string;
  message: string;
}

export interface GeoJsonValidationResult {
  ok: true;
  valid: boolean;
  technicalStatus: GeoJsonTechnicalStatus;
  tracesReady: boolean;
  regulationVersion: string;
  crs: "WGS84_EPSG_4326";
  featureCount: number;
  vertexCount: number;
  geometryTypes: string[];
  totalAreaHectares: number;
  minCoordinateDecimals: number;
  issues: GeoJsonIssue[];
  errors: string[];
  warnings: string[];
}

type Pos = [number, number];

function countDecimalPlaces(n: number): number {
  const s = String(n);
  if (s.includes("e-")) {
    const [, exp] = s.split("e-");
    return Number(exp ?? 0);
  }
  const dot = s.indexOf(".");
  return dot >= 0 ? s.length - dot - 1 : 0;
}

function ringAreaSqMeters(ring: Pos[]): number {
  if (ring.length < 4) return 0;
  let area = 0;
  const len = ring.length;
  for (let i = 0; i < len - 1; i++) {
    const p1 = ring[i]!;
    const p2 = ring[i + 1]!;
    const lon1 = p1[0] * DEG_TO_RAD;
    const lat1 = p1[1] * DEG_TO_RAD;
    const lon2 = p2[0] * DEG_TO_RAD;
    const lat2 = p2[1] * DEG_TO_RAD;
    area += (lon2 - lon1) * (2 + Math.sin(lat1) + Math.sin(lat2));
  }
  return Math.abs((area * EARTH_RADIUS_M * EARTH_RADIUS_M) / 2);
}

function orient(a: Pos, b: Pos, c: Pos): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function segmentsIntersect(a1: Pos, a2: Pos, b1: Pos, b2: Pos): boolean {
  const o1 = orient(a1, a2, b1);
  const o2 = orient(a1, a2, b2);
  const o3 = orient(b1, b2, a1);
  const o4 = orient(b1, b2, a2);
  return ((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0));
}

function hasSelfIntersection(ring: Pos[]): boolean {
  const segCount = ring.length - 1;
  if (segCount < 4) return false;
  for (let i = 0; i < segCount; i++) {
    for (let j = i + 2; j < segCount; j++) {
      if (i === 0 && j === segCount - 1) continue;
      if (segmentsIntersect(ring[i]!, ring[i + 1]!, ring[j]!, ring[j + 1]!)) {
        return true;
      }
    }
  }
  return false;
}

function isPos(p: unknown): p is Pos {
  return (
    Array.isArray(p) &&
    p.length >= 2 &&
    typeof p[0] === "number" &&
    typeof p[1] === "number" &&
    Number.isFinite(p[0]) &&
    Number.isFinite(p[1])
  );
}

export function validateEudrGeoJson(
  geojsonInput: unknown,
  opts: { commodity?: EudrCommodity; declaredAreaHectares?: number } = {}
): GeoJsonValidationResult {
  const issues: GeoJsonIssue[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];
  const geometryTypes = new Set<string>();
  let minDecimals = Number.POSITIVE_INFINITY;
  let totalAreaM2 = 0;
  let vertexCount = 0;
  let needsData = false;

  const pushIssue = (featureIndex: number, field: string, code: string, message: string) => {
    issues.push({ featureIndex, field, code, message });
    errors.push(message);
  };

  const rawLength = JSON.stringify(geojsonInput ?? null).length;
  if (rawLength > MAX_GEOJSON_CHARS) {
    pushIssue(0, "geojson", "PAYLOAD_TOO_LARGE", `GeoJSON exceeds ${MAX_GEOJSON_CHARS} chars limit.`);
    return {
      ok: true,
      valid: false,
      technicalStatus: "INVALID",
      tracesReady: false,
      regulationVersion: "EU 2023/1115 Art. 2(28) & TRACES RFC 7946",
      crs: "WGS84_EPSG_4326",
      featureCount: 0,
      vertexCount: 0,
      geometryTypes: [],
      totalAreaHectares: 0,
      minCoordinateDecimals: 0,
      issues,
      errors,
      warnings
    };
  }

  const features: Array<{
    originalIndex: number;
    geometry: Record<string, unknown>;
    properties: Record<string, unknown>;
  }> = [];
  let totalInputFeatures = 0;
  const obj = geojsonInput as Record<string, unknown> | null;

  if (!obj || typeof obj !== "object" || typeof obj.type !== "string") {
    pushIssue(0, "type", "INVALID_GEOJSON", "Input must be a valid GeoJSON object with a 'type' property.");
    return {
      ok: true,
      valid: false,
      technicalStatus: "INVALID",
      tracesReady: false,
      regulationVersion: "EU 2023/1115 Art. 2(28) & TRACES RFC 7946",
      crs: "WGS84_EPSG_4326",
      featureCount: 0,
      vertexCount: 0,
      geometryTypes: [],
      totalAreaHectares: 0,
      minCoordinateDecimals: 0,
      issues,
      errors,
      warnings
    };
  }

  if (obj.type === "FeatureCollection" && Array.isArray(obj.features)) {
    totalInputFeatures = obj.features.length;
    for (let i = 0; i < obj.features.length; i++) {
      const f = obj.features[i];
      const rec = f && typeof f === "object" ? (f as Record<string, unknown>) : null;
      const geom = rec?.geometry;
      if (!rec || !geom || typeof geom !== "object" || Array.isArray(geom)) {
        pushIssue(i, "geometry", "MISSING_GEOMETRY", `Feature ${i}: missing or null geometry.`);
        continue;
      }
      features.push({
        originalIndex: i,
        geometry: geom as Record<string, unknown>,
        properties: (rec.properties as Record<string, unknown>) ?? {}
      });
    }
  } else if (obj.type === "Feature") {
    totalInputFeatures = 1;
    if (!obj.geometry || typeof obj.geometry !== "object" || Array.isArray(obj.geometry)) {
      pushIssue(0, "geometry", "MISSING_GEOMETRY", "Feature 0: missing or null geometry.");
    } else {
      features.push({
        originalIndex: 0,
        geometry: obj.geometry as Record<string, unknown>,
        properties: (obj.properties as Record<string, unknown>) ?? {}
      });
    }
  } else if (["Point", "Polygon", "MultiPolygon"].includes(obj.type)) {
    totalInputFeatures = 1;
    features.push({ originalIndex: 0, geometry: obj, properties: {} });
  } else {
    pushIssue(0, "type", "UNSUPPORTED_TYPE", `Unsupported GeoJSON type "${obj.type}". Expected FeatureCollection, Feature, Point, Polygon, or MultiPolygon.`);
  }

  if (totalInputFeatures > MAX_GEOJSON_FEATURES) {
    pushIssue(0, "features", "TOO_MANY_FEATURES", `GeoJSON contains ${totalInputFeatures} features (max ${MAX_GEOJSON_FEATURES}).`);
  }

  if (totalInputFeatures === 0 && errors.length === 0) {
    pushIssue(0, "features", "EMPTY_FEATURES", "GeoJSON contains zero features.");
  }

  const checkCoord = (pos: Pos, featureIndex: number, field: string, ctx: string) => {
    vertexCount++;
    const [lon, lat] = pos;
    if (lon < -180 || lon > 180) {
      pushIssue(featureIndex, field, "OUT_OF_RANGE_LON", `${ctx}: longitude ${lon} out of WGS84 range [-180, 180] (check [lon, lat] order).`);
    }
    if (lat < -90 || lat > 90) {
      pushIssue(featureIndex, field, "OUT_OF_RANGE_LAT", `${ctx}: latitude ${lat} out of WGS84 range [-90, 90] (possible swapped [lat, lon] axes!).`);
    }
    const dec = Math.min(countDecimalPlaces(lon), countDecimalPlaces(lat));
    if (dec < minDecimals) minDecimals = dec;
    if (dec < 6) {
      pushIssue(featureIndex, field, "LOW_PRECISION", `${ctx}: coordinate precision has ${dec} decimal(s); EU TRACES requires at least 6 decimals.`);
    }
  };

  const validateRing = (
    ring: unknown,
    ringIndex: number,
    featureIndex: number,
    ctx: string
  ): Pos[] | null => {
    const ringLabel = ringIndex === 0 ? "outer ring" : `hole ring ${ringIndex}`;
    const ringField = `geometry.coordinates[${ringIndex}]`;
    if (!Array.isArray(ring) || ring.length < 4) {
      pushIssue(featureIndex, ringField, "TOO_FEW_VERTICES", `${ctx}: ${ringLabel} must have at least 4 positions.`);
      return null;
    }
    if (vertexCount + ring.length > MAX_GEOJSON_VERTICES) {
      pushIssue(featureIndex, "geometry.coordinates", "TOO_MANY_VERTICES", `Total vertices exceed max ${MAX_GEOJSON_VERTICES}.`);
      return null;
    }
    const typedRing: Pos[] = [];
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i];
      if (!isPos(p)) {
        pushIssue(featureIndex, `${ringField}[${i}]`, "INVALID_COORDINATE", `${ctx}: invalid coordinate in ${ringLabel} at index ${i}.`);
        return null;
      }
      checkCoord(p, featureIndex, `${ringField}[${i}]`, `${ctx}[ring ${ringIndex}][${i}]`);
      typedRing.push([p[0], p[1]]);
    }
    const first = typedRing[0]!;
    const last = typedRing[typedRing.length - 1]!;
    if (first[0] !== last[0] || first[1] !== last[1]) {
      pushIssue(featureIndex, ringField, "UNCLOSED_RING", `${ctx}: Polygon ${ringLabel} is not closed (first and last coordinate must match).`);
    }
    if (hasSelfIntersection(typedRing)) {
      pushIssue(featureIndex, ringField, "SELF_INTERSECTION", `${ctx}: Polygon ${ringLabel} has self-intersecting edges (rejected by EU TRACES).`);
    }
    return typedRing;
  };

  const validatePolygonRings = (rings: unknown[], featureIndex: number, ctx: string) => {
    if (!Array.isArray(rings) || rings.length === 0) {
      pushIssue(featureIndex, "geometry.coordinates", "MISSING_RING", `${ctx}: Polygon must have at least an outer ring.`);
      return;
    }
    const typedOuter = validateRing(rings[0], 0, featureIndex, ctx);
    if (!typedOuter) return;

    let area = ringAreaSqMeters(typedOuter);
    for (let h = 1; h < rings.length; h++) {
      const typedHole = validateRing(rings[h], h, featureIndex, ctx);
      if (typedHole) {
        area -= ringAreaSqMeters(typedHole);
      }
    }
    totalAreaM2 += Math.max(0, area);
  };

  if (features.length > 0 && totalInputFeatures <= MAX_GEOJSON_FEATURES) {
    features.forEach((feat) => {
      const idx = feat.originalIndex;
      const g = feat.geometry;
      const gType = String(g.type ?? "");
      geometryTypes.add(gType);

      if (gType === "Point") {
        if (!isPos(g.coordinates)) {
          pushIssue(idx, "geometry.coordinates", "INVALID_POINT", `Feature ${idx}: invalid Point coordinates.`);
        } else {
          checkCoord([g.coordinates[0], g.coordinates[1]], idx, "geometry.coordinates", `Feature ${idx} Point`);
        }
        const rawArea = feat.properties.Area ?? feat.properties.area ?? opts.declaredAreaHectares;
        if (opts.commodity !== "cattle") {
          if (rawArea === undefined || rawArea === null || typeof rawArea !== "number" || !Number.isFinite(rawArea) || rawArea <= 0) {
            needsData = true;
            pushIssue(
              idx,
              "properties.Area",
              "MISSING_PLOT_AREA",
              `Feature ${idx}: plot area in hectares is required for Point geometry on non-cattle commodities to verify the <= 4 ha rule.`
            );
          } else if (rawArea > 4) {
            pushIssue(
              idx,
              "geometry.type",
              "EXCEEDS_4_HECTARES_POINT",
              `Feature ${idx}: plot area (${rawArea} ha) > 4 ha requires a Polygon/MultiPolygon under EUDR Art. 2(28) (Point is only allowed <= 4 ha or for cattle).`
            );
          }
        }
      } else if (gType === "Polygon") {
        validatePolygonRings((g.coordinates as unknown[]) ?? [], idx, `Feature ${idx} Polygon`);
      } else if (gType === "MultiPolygon") {
        const polys = (g.coordinates as unknown[]) ?? [];
        if (!Array.isArray(polys) || polys.length === 0) {
          pushIssue(idx, "geometry.coordinates", "EMPTY_MULTIPOLYGON", `Feature ${idx}: MultiPolygon has no polygons.`);
        } else {
          polys.forEach((poly, pIdx) => {
            validatePolygonRings(poly as unknown[], idx, `Feature ${idx} MultiPolygon[${pIdx}]`);
          });
        }
      } else {
        pushIssue(idx, "geometry.type", "UNSUPPORTED_GEOMETRY", `Feature ${idx}: unsupported geometry type "${gType}". TRACES accepts Point, Polygon, or MultiPolygon.`);
      }
    });
  }

  const totalAreaHectares = Math.round((totalAreaM2 / 10_000) * 10_000) / 10_000;
  if (minDecimals === Number.POSITIVE_INFINITY) minDecimals = 0;

  if (opts.declaredAreaHectares !== undefined && totalAreaHectares > 0) {
    const diffRatio = Math.abs(totalAreaHectares - opts.declaredAreaHectares) / Math.max(opts.declaredAreaHectares, 0.01);
    if (diffRatio > 0.25) {
      warnings.push(
        `Computed WGS84 area (${totalAreaHectares} ha) differs >25% from declaredAreaHectares (${opts.declaredAreaHectares} ha).`
      );
    }
  }

  const hasNonDataError = issues.some((i) => i.code !== "MISSING_PLOT_AREA");
  const technicalStatus: GeoJsonTechnicalStatus = hasNonDataError
    ? "INVALID"
    : needsData
      ? "NEEDS_DATA"
      : "GEOMETRY_VALID";

  return {
    ok: true,
    valid: technicalStatus === "GEOMETRY_VALID",
    technicalStatus,
    tracesReady: technicalStatus === "GEOMETRY_VALID",
    regulationVersion: "EU 2023/1115 Art. 2(28) & TRACES RFC 7946",
    crs: "WGS84_EPSG_4326",
    featureCount: totalInputFeatures,
    vertexCount,
    geometryTypes: [...geometryTypes],
    totalAreaHectares,
    minCoordinateDecimals: minDecimals,
    issues,
    errors,
    warnings
  };
}
