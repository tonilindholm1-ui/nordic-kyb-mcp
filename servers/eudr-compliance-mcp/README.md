# EUDR Pre-Flight Compliance & TRACES GeoJSON Validator MCP (`eudr-compliance-mcp`)

Deterministic pre-flight compliance engine for the **EU Deforestation Regulation (EU) 2023/1115** and **Commission Implementing Regulation (EU) 2025/1093**, built for importers, exporters, supply-chain platforms, and AI agents.

## Why use this Actor?

- **Mandatory Compliance Deadlines:** EUDR applies on **30 December 2026** for medium/large operators and **30 June 2027** for micro/small enterprises. Non-compliance penalties can reach at least **4% of EU annual turnover**.
- **EU TRACES GeoJSON Pre-Flight Validation:** Catches common TRACES rejection errors *before* submission — swapped `[lat, lon]` axes, `< 6` decimal coordinate precision, unclosed polygons, self-intersecting rings, and violations of the **4-hectare rule** (`> 4 ha` plots require `Polygon`/`MultiPolygon`, except cattle establishments).
- **Zero External API Costs:** 100% deterministic regulatory logic with instant sub-10ms responses. Invalid inputs are never billed (`$0.00`).

## Actions & Pricing

| Tool / Action | Description | Price (USD) |
| :--- | :--- | :--- |
| `check_eudr_coverage` *(MCP)* | Regulated commodities, deadlines (2026/2027), 4 ha rule & risk tier overview | **$0.00** (Free) |
| `check_eudr_cn_scope` | Annex I HS/CN code scope check across all 7 commodities + exclusions | **$0.02** |
| `get_eudr_country_risk` | (EU) 2025/1093 country risk tier (`LOW` 1%, `STANDARD` 3%, `HIGH` 9%) | **$0.02** |
| `validate_eudr_geojson` | Full TRACES WGS84 GeoJSON validator (precision, area, self-intersection, 4 ha) | **$0.04** |
| `eudr_preflight_assessment` | Combined CN + country risk + GeoJSON + company size pre-flight verdict | **$0.06** |

## Disclaimer

Informational pre-flight validation only — does not submit Due Diligence Statements (DDS) to EU TRACES and does not constitute legal or customs advice.
