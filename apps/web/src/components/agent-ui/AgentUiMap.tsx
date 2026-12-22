import "leaflet/dist/leaflet.css";
import { AGENT_MAP_TILE_HOST, mapPositions, type AgentMapPoint } from "@t3tools/shared/agentUiMap";
import { useGT } from "gt-react";
import * as L from "leaflet";
import { CrosshairIcon, MapIcon, MinusIcon, PlusIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { observeResize } from "../../lib/observeResize";
import { useStableCallback } from "../../hooks/useStableCallback";
import { Button } from "../ui/button";
import { NativeSelect } from "../ui/select";

interface MapProps {
  readonly points: readonly AgentMapPoint[];
  readonly title?: string | undefined;
  readonly connect?: boolean | undefined;
  readonly selected?: string | undefined;
  readonly height?: number | undefined;
  readonly autoLoadStreets?: boolean | undefined;
  readonly onSelect?: ((id: string) => void) | undefined;
}

class CoordinateGrid extends L.GridLayer {
  protected override createTile(coords: L.Coords) {
    const tile = document.createElement("div");
    const corner = L.CRS.EPSG3857.pointToLatLng(coords.scaleBy(this.getTileSize()), coords.z);
    tile.className =
      "border-t border-l border-border p-1 text-xs text-muted-foreground tabular-nums";
    tile.textContent = String(corner.lat.toFixed(3)) + "° · " + corner.lng.toFixed(3) + "°";
    return tile;
  }
}

function caption(p: AgentMapPoint) {
  return (
    [p.time, p.label].filter(Boolean).join(" · ") || `${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}`
  );
}

function fit(map: L.Map, positions: L.LatLngTuple[]) {
  map.fitBounds(positions, { padding: [32, 32], maxZoom: 16, animate: false });
}

function bindMapZoom(map: L.Map) {
  const el = map.getContainer();
  const events = new AbortController();
  const options = { passive: false, signal: events.signal };
  let pending: { anchor: L.Point; delta: number } | undefined;
  let frame = 0;
  let pinch: { anchor: L.Point; scale: number } | undefined;

  function zoom(anchor: L.Point, delta: number) {
    pending = { anchor, delta: (pending?.delta ?? 0) + delta };
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const { anchor, delta } = pending!;
      pending = undefined;
      const current = map.getZoom();
      const next = Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), current + delta));
      if (next !== current) map.setZoomAround(anchor, next, { animate: false });
    });
  }

  el.addEventListener(
    "wheel",
    (event) => {
      if (!event.metaKey && !event.ctrlKey) return;
      const mode = event.deltaMode;
      const delta = event.deltaY;
      if (!delta) return;
      event.preventDefault();
      event.stopPropagation();
      if (pinch) return;
      // Chromium and Firefox report trackpad pinch as Ctrl+wheel. Safari uses gesture events.
      const unit =
        mode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : mode === WheelEvent.DOM_DELTA_PAGE
            ? el.clientHeight
            : 1;
      zoom(map.mouseEventToContainerPoint(event), (-delta * unit) / 100);
    },
    options,
  );
  el.addEventListener(
    "gesturestart",
    (event) => {
      event.preventDefault();
      const anchor =
        event instanceof MouseEvent
          ? map.mouseEventToContainerPoint(event)
          : map.getSize().divideBy(2);
      pinch = { anchor, scale: 1 };
    },
    options,
  );
  el.addEventListener(
    "gesturechange",
    (event) => {
      if (!pinch) return;
      event.preventDefault();
      const scale = "scale" in event ? event.scale : undefined;
      if (typeof scale !== "number" || !Number.isFinite(scale) || scale <= 0) return;
      zoom(pinch.anchor, Math.log2(scale / pinch.scale));
      pinch.scale = scale;
    },
    options,
  );
  el.addEventListener(
    "gestureend",
    () => {
      pinch = undefined;
    },
    options,
  );

  return () => {
    events.abort();
    cancelAnimationFrame(frame);
  };
}

function MapCanvas({
  points,
  title,
  connect,
  selected,
  height,
  autoLoadStreets,
  onSelect,
}: MapProps) {
  const gt = useGT();
  const container = useRef<HTMLDivElement>(null);
  const leaflet = useRef<L.Map | null>(null);
  const [streets, setStreets] = useState(autoLoadStreets ?? false);
  const [failed, setFailed] = useState(false);
  const [current, setCurrent] = useState("");
  const [locations] = useState(points);
  const [positions] = useState(() => mapPositions(locations));
  const active = locations.findIndex((p) => p.id === (selected ?? current));
  const choose = useStableCallback((id: string) => {
    setCurrent(id);
    onSelect?.(id);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mount Leaflet and keep its viewport sized to the host element
  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const map = L.map(el, {
      minZoom: 1,
      maxZoom: 19,
      zoomControl: false,
      attributionControl: false,
      scrollWheelZoom: false,
      zoomSnap: 0,
      preferCanvas: true,
      zoomAnimation: false,
    });
    leaflet.current = map;
    new CoordinateGrid({ tileSize: 192, opacity: 0.68 }).addTo(map);
    L.control.scale({ imperial: false }).addTo(map);
    fit(map, positions);
    if (connect && positions.length > 1)
      L.polyline(positions, {
        color: "#0d9488",
        weight: 3,
        opacity: 0.8,
        interactive: false,
      }).addTo(map);
    for (const [i, position] of positions.entries()) {
      const p = locations[i]!;
      const name = document.createElement("span");
      name.textContent = caption(p);
      L.circleMarker(position, {
        radius: locations.length > 100 ? 4 : 6,
        weight: 1.5,
        color: "#f0fdfa",
        fillColor: "#0f766e",
        fillOpacity: 0.9,
      })
        .bindTooltip(name, { direction: "top", offset: [0, -6] })
        .on("click", () => choose(p.id))
        .addTo(map);
    }
    const stop = observeResize(el, () => map.invalidateSize({ animate: false }));
    const stopZoom = bindMapZoom(map);
    return () => {
      stopZoom();
      stop();
      map.remove();
      leaflet.current = null;
    };
  }, [choose, connect, locations, positions]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- attach the remote tile layer only while explicitly enabled
  useEffect(() => {
    const map = leaflet.current;
    if (!map || !streets) return;
    const layer = L.tileLayer(`https://${AGENT_MAP_TILE_HOST}/{z}/{x}/{y}.png`, {
      maxZoom: 19,
      updateWhenIdle: true,
      keepBuffer: 1,
      referrerPolicy: "origin",
    })
      .on("tileerror", () => setFailed(true))
      .addTo(map);
    return () => {
      layer.remove();
    };
  }, [streets]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reflect the selected point in the Leaflet layer
  useEffect(() => {
    const map = leaflet.current;
    const point = positions[active];
    if (!map || !point) return;
    const marker = L.circleMarker(point, {
      radius: 9,
      weight: 3,
      color: "#fff",
      fillColor: "#ea580c",
      fillOpacity: 1,
      interactive: false,
    }).addTo(map);
    map.panInside(point, { padding: [30, 30], animate: false });
    return () => {
      marker.remove();
    };
  }, [active, positions]);
  const currentPoint = locations[active];
  return (
    <section className="flex min-w-0 flex-col gap-2" aria-label={title || gt`Map`}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1 truncate text-sm font-medium">{title || gt`Map`}</div>
        <Button
          type="button"
          size="sm"
          variant={streets ? "default" : "outline"}
          aria-pressed={streets}
          onClick={() => {
            setFailed(false);
            setStreets(!streets);
          }}
        >
          <MapIcon />
          {streets ? gt`Hide streets` : gt`Load streets`}
        </Button>
      </div>
      <div className="relative isolate overflow-hidden rounded-lg border border-border">
        <div
          role="region"
          aria-label={title || gt`Map`}
          ref={container}
          className="h-80 w-full bg-muted!"
          style={{ height }}
        />
        <div className="absolute start-3 top-3 z-[1001] flex flex-col gap-1">
          <Button
            type="button"
            size="icon-sm"
            variant="media-control"
            aria-label={gt`Zoom in`}
            onClick={() => leaflet.current?.zoomIn()}
          >
            <PlusIcon />
          </Button>
          <Button
            type="button"
            size="icon-sm"
            variant="media-control"
            aria-label={gt`Zoom out`}
            onClick={() => leaflet.current?.zoomOut()}
          >
            <MinusIcon />
          </Button>
          <Button
            type="button"
            size="icon-sm"
            variant="media-control"
            aria-label={gt`Show all points`}
            onClick={() => {
              if (leaflet.current) fit(leaflet.current, positions);
            }}
          >
            <CrosshairIcon />
          </Button>
        </div>
        {streets ? (
          <a
            className="absolute end-0 bottom-0 z-[1001] bg-background/95 px-2 text-xs text-foreground underline"
            href="https://www.openstreetmap.org/copyright"
            target="_blank"
            rel="noopener noreferrer"
          >
            © {"OpenStreetMap"}
          </a>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <div className="min-w-0 max-w-full flex-auto">
          <NativeSelect
            aria-label={gt`Map point`}
            value={active < 0 ? "" : String(active)}
            onChange={(event) => choose(locations[Number(event.target.value)]!.id)}
          >
            <option value="" disabled>
              {gt`Select a point`} ({locations.length})
            </option>
            {locations.map((p, i) => (
              <option key={p.id} value={i}>
                {i + 1} · {caption(p)}
              </option>
            ))}
          </NativeSelect>
        </div>
        {currentPoint ? (
          <span className="tabular-nums">
            {currentPoint.lat.toFixed(5)}, {currentPoint.lon.toFixed(5)}
          </span>
        ) : null}
      </div>
      {!streets ? (
        <p className="text-xs text-muted-foreground">{gt`Loading streets shares the visible area with OpenStreetMap.`}</p>
      ) : failed ? (
        <p
          role="status"
          className="text-xs text-muted-foreground"
        >{gt`Some map tiles could not load.`}</p>
      ) : null}
    </section>
  );
}

export function AgentUiMap(props: MapProps) {
  const gt = useGT();
  if (!props.points.length)
    return <p className="text-sm text-muted-foreground">{gt`No valid coordinates.`}</p>;
  // Polling can return identical records in a fresh array. Reset the viewport and tile consent only for new data.
  return (
    <MapCanvas
      key={JSON.stringify([props.points, props.connect, props.autoLoadStreets])}
      {...props}
    />
  );
}
