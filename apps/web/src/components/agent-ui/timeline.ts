import type { AgentMapPoint } from "@t3tools/shared/agentUiMap";

export interface Fix {
  lat: number;
  lon: number;
  at: number;
  until: number;
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}
function time(value: unknown) {
  return typeof value === "string" ? Date.parse(value) : NaN;
}

function location(value: unknown) {
  const row = object(value);
  const raw = typeof value === "string" ? value : (row.latLng ?? row.LatLng);
  if (typeof raw !== "string") return;
  const pair = /^(?:geo:)?\s*(-?\d+(?:\.\d+)?)°?,\s*(-?\d+(?:\.\d+)?)°?\s*$/.exec(raw);
  if (!pair) return;
  const lat = Number(pair[1]),
    lon = Number(pair[2]);
  if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return { lat, lon };
}

export function readTimeline(data: unknown) {
  const json = object(data);
  const segments = Array.isArray(data) ? data : json.semanticSegments;
  const fixes: Fix[] = [];
  function add(place: unknown, at: number, end = at) {
    if (!Number.isFinite(at)) return;
    const point = location(place);
    if (point) fixes.push({ ...point, at, until: end > at ? end : at });
  }
  if (Array.isArray(segments))
    for (const item of segments) {
      const s = object(item),
        start = time(s.startTime),
        end = time(s.endTime);
      const visit = object(object(s.visit).topCandidate);
      add(visit.placeLocation, start, end);
      const move = object(s.activity);
      add(move.start, start);
      add(move.end, end);
      if (Array.isArray(s.timelinePath))
        for (const entry of s.timelinePath) {
          const p = object(entry);
          add(
            p.point,
            p.time != null
              ? time(p.time)
              : start + Number(p.durationMinutesOffsetFromStartTime) * 60_000,
          );
        }
    }
  if (Array.isArray(json.rawSignals))
    for (const entry of json.rawSignals) {
      const pos = object(object(entry).position);
      if (Number(pos.accuracyMeters) > 500) continue;
      add(pos, time(pos.timestamp));
    }
  return fixes.sort((a, b) => a.at - b.at);
}

export function dayKey(at: number) {
  const d = new Date(at);
  return [
    String(d.getFullYear()).padStart(4, "0"),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}

export function timelineRange(day: string, weekend: boolean) {
  const start = new Date(day + "T00:00:00");
  if (weekend) start.setDate(start.getDate() - ((start.getDay() + 2) % 7));
  const end = new Date(start);
  end.setDate(end.getDate() + (weekend ? 3 : 1));
  return { start: start.getTime(), end: end.getTime() };
}

export function timelinePoints(fixes: readonly Fix[], day: string, weekend: boolean) {
  const { start, end } = timelineRange(day, weekend);
  const hits = fixes.filter((f) => f.at < end && (f.at >= start || f.until > start));
  const clock = new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    ...(weekend ? { weekday: "short" } : {}),
  });
  const points: AgentMapPoint[] = [];
  // Keep stops even on days with thousands of raw GPS samples.
  const stride = Math.ceil(hits.length / 1000);
  for (const [i, f] of hits.entries()) {
    if (f.at === f.until && i % stride !== 0 && i !== hits.length - 1) continue;
    const from = clock.format(Math.max(f.at, start));
    const to = clock.format(Math.min(f.until, end - 1));
    points.push({
      id: String(i),
      lat: f.lat,
      lon: f.lon,
      label: "",
      time: from === to ? from : from + "–" + to,
    });
  }
  return points;
}
