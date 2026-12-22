export interface AgentMapPoint {
  readonly lat: number;
  readonly lon: number;
  readonly id: string;
  readonly label: string;
  readonly time: string;
}

export const MAX_AGENT_MAP_HEIGHT = 2048;
export const AGENT_MAP_TILE_HOST = "tile.openstreetmap.org";

export function agentMapHeight(value: unknown): number | undefined {
  return typeof value === "number" && value >= 1 && value <= MAX_AGENT_MAP_HEIGHT
    ? value
    : undefined;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const text = (value: unknown) => (typeof value === "string" ? value.trim().slice(0, 240) : "");

export function agentMapPoints(items: unknown): AgentMapPoint[] {
  if (!Array.isArray(items)) return [];
  const points: AgentMapPoint[] = [];
  for (const [i, item] of items.entries()) {
    if (!record(item)) continue;
    const lat = item.lat ?? item.latitude;
    const lon = item.lon ?? item.lng ?? item.longitude;
    if (
      typeof lat !== "number" ||
      !Number.isFinite(lat) ||
      Math.abs(lat) > 90 ||
      typeof lon !== "number" ||
      !Number.isFinite(lon) ||
      Math.abs(lon) > 180
    )
      continue;
    points.push({
      lat,
      lon,
      id: text(item.id) || String(i),
      label: text(item.label) || text(item.name) || text(item.kind),
      time: text(item.time),
    });
  }
  return points;
}

// Older documents show coordinates as a Vega-Lite scatter plot.
export function chartMapPoints(spec: unknown): AgentMapPoint[] {
  if (!record(spec) || !record(spec.encoding) || !record(spec.data) || spec.transform) return [];
  const { x, y } = spec.encoding;
  const mark = record(spec.mark) ? spec.mark.type : spec.mark;
  if (
    (mark !== "circle" && mark !== "point") ||
    !record(x) ||
    !record(y) ||
    !["lon", "lng", "longitude"].includes(String(x.field)) ||
    !["lat", "latitude"].includes(String(y.field))
  )
    return [];
  return agentMapPoints(spec.data.values);
}

// Split at the largest gap so points either side of 180° share a viewport.
export function mapPositions(points: readonly AgentMapPoint[]): [number, number][] {
  const longitudes = points.map((p) => p.lon).sort((a, b) => a - b);
  const first = longitudes[0],
    last = longitudes.at(-1);
  if (first === undefined || last === undefined) return [];
  let gap = 360 - last + first;
  let start = first;
  for (let i = 1; i < longitudes.length; i++) {
    const next = longitudes[i]!;
    const diff = next - longitudes[i - 1]!;
    if (diff > gap) {
      gap = diff;
      start = next;
    }
  }
  return points.map((p) => [
    Math.max(-85.051129, Math.min(85.051129, p.lat)),
    p.lon < start ? p.lon + 360 : p.lon,
  ]);
}
