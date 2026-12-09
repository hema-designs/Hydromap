import { useEffect, useMemo, useRef, useState } from "react";
import mapboxgl, { type Map as MapboxMap } from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import {
  AlertTriangle,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock3,
  CloudRain,
  Compass,
  Layers3,
  LoaderCircle,
  LocateFixed,
  MapPin,
  Menu,
  Navigation,
  Play,
  Route,
  Search,
  ShieldCheck,
  SkipForward,
  X,
} from "lucide-react";

const MAPBOX_TOKEN =
  "pk.eyJ1IjoiaGVtYWFuaWxrdW1hcjgiLCJhIjoiY213YWJxb3NzMGF0ZDJ5c2Fma3ZqMndvMiJ9.9CCq0MKRU1PmF8tD86QNXg";

type LocationOption = {
  name: string;
  fullName: string;
  coordinates: [number, number];
};

const PLACES: LocationOption[] = [
  { name: "Indiranagar", fullName: "Indiranagar, Bengaluru", coordinates: [77.6408, 12.9784] },
  { name: "Koramangala", fullName: "Koramangala, Bengaluru", coordinates: [77.6245, 12.9352] },
  { name: "MG Road", fullName: "MG Road, Bengaluru", coordinates: [77.6067, 12.9756] },
  { name: "Bellandur", fullName: "Bellandur, Bengaluru", coordinates: [77.6781, 12.9255] },
  { name: "HSR Layout", fullName: "HSR Layout, Bengaluru", coordinates: [77.6382, 12.9116] },
  { name: "Whitefield", fullName: "Whitefield, Bengaluru", coordinates: [77.7499, 12.9698] },
];

const HOTSPOTS = [
  {
    name: "Bellandur Lake Road",
    area: "Bellandur",
    base: 76,
    coordinates: [77.674, 12.929],
  },
  {
    name: "Silk Board Junction",
    area: "BTM Layout",
    base: 68,
    coordinates: [77.6227, 12.9177],
  },
  {
    name: "Sony World Junction",
    area: "Koramangala",
    base: 59,
    coordinates: [77.6229, 12.9394],
  },
  {
    name: "Outer Ring Road",
    area: "Mahadevapura",
    base: 54,
    coordinates: [77.6967, 12.9786],
  },
  {
    name: "Agara Lake Junction",
    area: "HSR Layout",
    base: 49,
    coordinates: [77.6435, 12.9236],
  },
  {
    name: "Varthur Main Road",
    area: "Whitefield",
    base: 45,
    coordinates: [77.7445, 12.9568],
  },
];

type Risk = "Low" | "Moderate" | "High" | "Very high";
type ZoneProperties = {
  id: string;
  name: string;
  base: number;
  score: number;
  risk: Risk;
  depth: number;
};

const RISK_COLORS: Record<Risk, string> = {
  Low: "#80d6b0",
  Moderate: "#f1d36f",
  High: "#eea368",
  "Very high": "#e56f69",
};

type DirectionRoute = {
  geometry: { type: "LineString"; coordinates: [number, number][] };
  duration: number;
  distance: number;
  steps: DirectionStep[];
  provenance: "direct" | "detour";
};

type DirectionStep = {
  instruction: string;
  distance: number;
  duration: number;
  location: [number, number];
};

type RouteOption = DirectionRoute & {
  exposure: number;
  floodedDistance: number;
  hazardSegments: [number, number][][];
  hazardRuns: HazardRun[];
  intersectedZoneIds: string[];
};

type HazardRun = {
  entry: [number, number];
  midpoint: [number, number];
  exit: [number, number];
  zoneIds: string[];
};

function getRisk(score: number): Risk {
  if (score >= 78) return "Very high";
  if (score >= 57) return "High";
  if (score >= 36) return "Moderate";
  return "Low";
}

function makeHex(center: number[], radiusX = 0.0074, radiusY = 0.0064) {
  const points = Array.from({ length: 6 }, (_, index) => {
    const angle = (Math.PI / 180) * (60 * index + 30);
    return [center[0] + radiusX * Math.cos(angle), center[1] + radiusY * Math.sin(angle)];
  });
  return [...points, points[0]];
}

function createZones(rainfall: number) {
  const features: any[] = [];
  const names = ["Central", "East", "Lakeside", "South", "North", "Market"];

  for (let row = 0; row < 8; row += 1) {
    for (let col = 0; col < 9; col += 1) {
      const lng = 77.568 + col * 0.0158 + (row % 2 ? 0.0079 : 0);
      const lat = 13.018 - row * 0.0121;
      const wave = (row * 17 + col * 23 + (row + col) * 7) % 58;
      const lakeInfluence = Math.max(0, 18 - Math.abs(lng - 77.67) * 220);
      const base = Math.min(86, 6 + wave * 0.75 + lakeInfluence * 0.65);
      const score = Math.min(100, Math.round(base + rainfall * 0.35));
      const properties: ZoneProperties = {
        id: `HM-${row + 1}${String(col + 1).padStart(2, "0")}`,
        name: `${names[(row + col) % names.length]} Zone ${row + 1}${col + 1}`,
        base,
        score,
        risk: getRisk(score),
        depth: Math.round(Math.max(0, score - 28) * 0.82),
      };
      features.push({
        type: "Feature",
        id: properties.id,
        properties,
        geometry: { type: "Polygon", coordinates: [makeHex([lng, lat])] },
      });
    }
  }

  return { type: "FeatureCollection", features };
}

function pointInPolygon(point: [number, number], polygon: number[][]) {
  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index++) {
    const [x, y] = polygon[index];
    const [previousX, previousY] = polygon[previous];
    const intersects =
      y > point[1] !== previousY > point[1] &&
      point[0] < ((previousX - x) * (point[1] - y)) / (previousY - y) + x;
    if (intersects) inside = !inside;
  }
  return inside;
}

function getHighRiskZoneIds(point: [number, number], zones: ReturnType<typeof createZones>) {
  return zones.features
    .filter(
      (zone: any) =>
        (zone.properties.risk === "High" || zone.properties.risk === "Very high") &&
        pointInPolygon(point, zone.geometry.coordinates[0]),
    )
    .map((zone: any) => String(zone.properties.id));
}

function enrichRoute(route: DirectionRoute, zones: ReturnType<typeof createZones>): RouteOption {
  const coordinates = route.geometry.coordinates;
  const zoneIdsByPoint = coordinates.map((point) => getHighRiskZoneIds(point, zones));
  const risky = zoneIdsByPoint.map((zoneIds) => zoneIds.length > 0);
  const hazardSegments: [number, number][][] = [];
  const hazardRuns: HazardRun[] = [];
  let runStart = -1;
  let runZoneIds = new Set<string>();

  const finishRun = (endIndex: number) => {
    if (runStart < 0) return;
    const safeEndIndex = Math.max(runStart + 1, endIndex);
    const middleIndex = Math.floor((runStart + safeEndIndex) / 2);
    hazardRuns.push({
      entry: coordinates[runStart],
      midpoint: coordinates[middleIndex],
      exit: coordinates[safeEndIndex],
      zoneIds: [...runZoneIds],
    });
    runStart = -1;
    runZoneIds = new Set<string>();
  };

  for (let index = 1; index < coordinates.length; index += 1) {
    if (risky[index] || risky[index - 1]) {
      hazardSegments.push([coordinates[index - 1], coordinates[index]]);
      if (runStart < 0) runStart = index - 1;
      for (const zoneId of [...zoneIdsByPoint[index - 1], ...zoneIdsByPoint[index]]) {
        runZoneIds.add(zoneId);
      }
    } else {
      finishRun(index - 1);
    }
  }
  finishRun(coordinates.length - 1);

  const exposure = Math.round((risky.filter(Boolean).length / Math.max(1, risky.length)) * 100);
  return {
    ...route,
    exposure,
    floodedDistance: Number(((route.distance / 1000) * (exposure / 100)).toFixed(1)),
    hazardSegments,
    hazardRuns,
    intersectedZoneIds: [...new Set(zoneIdsByPoint.flat())],
  };
}

function isHighRiskPoint(point: [number, number], zones: ReturnType<typeof createZones>) {
  return getHighRiskZoneIds(point, zones).length > 0;
}

function generateDetourWaypoints(
  route: RouteOption,
  zones: ReturnType<typeof createZones>,
): [number, number][][] {
  const runs = route.hazardRuns.slice(0, 2);
  const runCandidates = runs.map((run) => {
    const latitudeScale = Math.cos((run.midpoint[1] * Math.PI) / 180);
    const deltaLngKm = (run.exit[0] - run.entry[0]) * 111 * latitudeScale;
    const deltaLatKm = (run.exit[1] - run.entry[1]) * 111;
    const magnitude = Math.hypot(deltaLngKm, deltaLatKm) || 1;
    const perpendicular = [-deltaLatKm / magnitude, deltaLngKm / magnitude];
    const candidates: [number, number][] = [];

    for (const side of [-1, 1]) {
      for (const offsetKm of [1.4, 2.1, 2.8]) {
        const point: [number, number] = [
          run.midpoint[0] + (perpendicular[0] * side * offsetKm) / (111 * latitudeScale),
          run.midpoint[1] + (perpendicular[1] * side * offsetKm) / 111,
        ];
        const withinBengaluru =
          point[0] >= 77.45 && point[0] <= 77.85 && point[1] >= 12.8 && point[1] <= 13.15;
        if (withinBengaluru && !isHighRiskPoint(point, zones)) {
          candidates.push(point);
          break;
        }
      }
    }
    return candidates;
  });

  const waypointSets: [number, number][][] = runCandidates.flat().map((candidate) => [candidate]);
  if (runCandidates.length > 1) {
    for (const first of runCandidates[0]) {
      for (const second of runCandidates[1]) {
        waypointSets.push([first, second]);
      }
    }
  }
  return waypointSets.slice(0, 6);
}

function geometrySignature(route: DirectionRoute) {
  const coordinates = route.geometry.coordinates;
  const stride = Math.max(1, Math.floor(coordinates.length / 12));
  return coordinates
    .filter((_, index) => index % stride === 0 || index === coordinates.length - 1)
    .map(([lng, lat]) => `${lng.toFixed(4)},${lat.toFixed(4)}`)
    .join("|");
}

function rankRoutes(routes: RouteOption[]) {
  return [...routes].sort(
    (first, second) =>
      Number(first.exposure > 0) - Number(second.exposure > 0) ||
      first.exposure - second.exposure ||
      first.floodedDistance - second.floodedDistance ||
      first.duration - second.duration,
  );
}

function emptyFeatureCollection() {
  return { type: "FeatureCollection", features: [] } as any;
}

function LocationSearch({
  label,
  value,
  onSelect,
  onUseCurrentLocation,
  locating = false,
}: {
  label: string;
  value: LocationOption;
  onSelect: (location: LocationOption) => void;
  onUseCurrentLocation?: () => void;
  locating?: boolean;
}) {
  const [query, setQuery] = useState(value.name);
  const [suggestions, setSuggestions] = useState<LocationOption[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => setQuery(value.name), [value]);

  useEffect(() => {
    if (!open || query.trim().length < 2 || query === value.name) {
      setSuggestions(
        query === value.name ? PLACES.filter((place) => place.name !== value.name) : [],
      );
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setSuggestions(
        PLACES.filter(
          (place) =>
            place.name.toLowerCase().includes(query.toLowerCase()) && place.name !== value.name,
        ),
      );
      setLoading(true);
      fetch(
        `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(query)}.json?autocomplete=true&country=in&limit=5&proximity=77.626,12.963&types=place,locality,neighborhood,address,poi&access_token=${MAPBOX_TOKEN}`,
        { signal: controller.signal },
      )
        .then((response) => {
          if (!response.ok) throw new Error("Search unavailable");
          return response.json();
        })
        .then((data) => {
          setSuggestions(
            (data.features || []).map((feature: any) => ({
              name: feature.text,
              fullName: feature.place_name,
              coordinates: feature.center as [number, number],
            })),
          );
        })
        .catch((error) => {
          if (error.name !== "AbortError") setSuggestions([]);
        })
        .finally(() => setLoading(false));
    }, 280);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, open, value.name]);

  return (
    <div className="location-search">
      <label>
        <span>{label}</span>
        <div className="location-input">
          <Search size={13} />
          <input
            value={query}
            onFocus={() => setOpen(true)}
            onBlur={() => window.setTimeout(() => setOpen(false), 150)}
            onChange={(event) => {
              setQuery(event.target.value);
              setOpen(true);
            }}
            aria-label={`${label} location`}
            autoComplete="off"
          />
          {(loading || locating) && <LoaderCircle className="search-spinner" size={13} />}
        </div>
      </label>
      {open && (Boolean(onUseCurrentLocation) || suggestions.length > 0) && (
        <div
          className="location-suggestions"
          onWheel={(event) => event.stopPropagation()}
          onTouchMove={(event) => event.stopPropagation()}
        >
          {onUseCurrentLocation && (
            <button
              className="current-location-option"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onUseCurrentLocation();
                setOpen(false);
              }}
              disabled={locating}
            >
              {locating ? (
                <LoaderCircle className="search-spinner" size={13} />
              ) : (
                <LocateFixed size={13} />
              )}
              <span>
                <strong>{locating ? "Locating…" : "Use current location"}</strong>
                <small>Use this device's GPS position</small>
              </span>
            </button>
          )}
          {suggestions.map((suggestion, index) => (
            <button
              key={`${suggestion.fullName}-${index}`}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onSelect(suggestion);
                setQuery(suggestion.name);
                setOpen(false);
              }}
            >
              <MapPin size={13} />
              <span>
                <strong>{suggestion.name}</strong>
                <small>{suggestion.fullName}</small>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function RainChart({ rainfall }: { rainfall: number }) {
  const values = [
    rainfall,
    Math.max(0, Math.round(rainfall * 0.8)),
    Math.max(0, Math.round(rainfall * 0.55)),
  ];
  const hourlyValues = [
    values[0],
    Math.round(rainfall * 1.18),
    Math.round(rainfall * 0.92),
    values[1],
    Math.round(rainfall * 0.98),
    Math.round(rainfall * 0.68),
    values[2],
  ].map((value) => Math.min(80, value));
  const points = hourlyValues.map((value, index) => ({
    x: 10 + index * (260 / 6),
    y: 57 - (value / 80) * 46,
  }));
  const curvePath = points.reduce((path, point, index) => {
    if (index === 0) return `M ${point.x} ${point.y}`;
    const previous = points[index - 1];
    const controlX = (point.x - previous.x) * 0.36;
    return `${path} C ${previous.x + controlX} ${previous.y}, ${point.x - controlX} ${point.y}, ${point.x} ${point.y}`;
  }, "");
  const areaPath = `${curvePath} L 270 61 L 10 61 Z`;
  const timeLabels = ["Now", "+3h", "+6h"];
  return (
    <div
      className="rain-chart"
      aria-label={`Simulated rainfall forecast: ${values[0]} millimetres per hour now, ${values[1]} in 3 hours, and ${values[2]} in 6 hours`}
    >
      <svg viewBox="0 0 280 66" role="img">
        <title>
          Simulated forecast: {values[0]} millimetres per hour now, {values[1]} in 3 hours,
          and {values[2]} in 6 hours
        </title>
        <defs>
          <linearGradient id="rainSparkFade" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#a9e7cc" stopOpacity=".38" />
            <stop offset="100%" stopColor="#ecfdf5" stopOpacity=".04" />
          </linearGradient>
        </defs>
        <path className="chart-fade" d={areaPath} />
        <path className="chart-curve" d={curvePath} />
      </svg>
      <div className="chart-baseline" aria-hidden="true">
        {timeLabels.map((label, index) => (
          <span key={label}>
            <small>{label}</small>
            <strong>{values[index]} mm/hr</strong>
          </span>
        ))}
      </div>
    </div>
  );
}

function AppLogo() {
  return (
    <div className="brand-mark" aria-hidden="true">
      <svg viewBox="0 0 32 32">
        <path d="M8 7.5 16 3l8 4.5v9L16 21l-8-4.5v-9Z" />
        <path d="M8 15.5 16 20l8-4.5v9L16 29l-8-4.5v-9Z" opacity=".52" />
      </svg>
    </div>
  );
}

export default function App() {
  const mapContainer = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapboxMap | null>(null);
  const selectedZoneIdRef = useRef<string | null>(null);
  const routeEndpointsRef = useRef("");
  const [rainfall, setRainfall] = useState(32);
  const rainfallRef = useRef(rainfall);
  const [fromLocation, setFromLocation] = useState<LocationOption>(PLACES[0]);
  const [toLocation, setToLocation] = useState<LocationOption>(PLACES[1]);
  const [selectedZone, setSelectedZone] = useState<ZoneProperties | null>(null);
  const [directionRoutes, setDirectionRoutes] = useState<DirectionRoute[]>([]);
  const [selectedRouteIndex, setSelectedRouteIndex] = useState(0);
  const [routeStatus, setRouteStatus] = useState<
    "idle" | "loading" | "searching" | "ready" | "error"
  >("idle");
  const [routeError, setRouteError] = useState("");
  const [navigationActive, setNavigationActive] = useState(false);
  const [navigationStepIndex, setNavigationStepIndex] = useState(0);
  const [routePlannerExpanded, setRoutePlannerExpanded] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [showAllAreas, setShowAllAreas] = useState(false);
  const [locatingUser, setLocatingUser] = useState(false);
  const [locationError, setLocationError] = useState("");
  const [layersOpen, setLayersOpen] = useState(false);
  const [riskLayerVisible, setRiskLayerVisible] = useState(false);
  const [routeLayerVisible, setRouteLayerVisible] = useState(true);
  const [mapLoaded, setMapLoaded] = useState(false);
  const zones = useMemo(() => createZones(rainfall), [rainfall]);
  const routeOptions = useMemo(
    () => rankRoutes(directionRoutes.map((route) => enrichRoute(route, zones))),
    [directionRoutes, zones],
  );
  const highRiskCount = zones.features.filter(
    (feature: any) => feature.properties.risk === "High" || feature.properties.risk === "Very high",
  ).length;
  const rainfallLevel =
    rainfall <= 15 ? "Light" : rainfall <= 35 ? "Moderate" : rainfall <= 55 ? "Heavy" : "Extreme";
  const rainfallTone = rainfallLevel.toLowerCase();

  useEffect(() => {
    rainfallRef.current = rainfall;
  }, [rainfall]);

  useEffect(() => {
    if (!mapContainer.current || mapRef.current) return;
    mapboxgl.accessToken = MAPBOX_TOKEN;

    const map = new mapboxgl.Map({
      container: mapContainer.current,
      style: "mapbox://styles/mapbox/light-v11",
      center: [77.626, 12.963],
      zoom: 11.8,
      minZoom: 10,
      attributionControl: false,
    });

    mapRef.current = map;
    map.addControl(new mapboxgl.NavigationControl({ showCompass: false }), "bottom-right");
    map.addControl(new mapboxgl.AttributionControl({ compact: true }), "bottom-right");

    map.on("load", () => {
      const paintIfPresent = (layer: string, property: string, value: string) => {
        if (map.getLayer(layer)) map.setPaintProperty(layer, property as any, value);
      };
      paintIfPresent("land", "background-color", "#f7f4ee");
      paintIfPresent("water", "fill-color", "#a9dded");
      paintIfPresent("landuse", "fill-color", "#e5f0e7");
      paintIfPresent("national-park", "fill-color", "#d8ebdc");
      paintIfPresent("road-street", "line-color", "#ffffff");
      paintIfPresent("road-secondary-tertiary", "line-color", "#fffdf7");
      paintIfPresent("road-primary", "line-color", "#fff4cf");

      map.addSource("risk-zones", {
        type: "geojson",
        data: createZones(rainfallRef.current) as any,
      });
      map.addLayer({
        id: "risk-zones-fill",
        type: "fill",
        source: "risk-zones",
        layout: { visibility: "none" },
        paint: {
          "fill-color": [
            "match",
            ["get", "risk"],
            "Low",
            RISK_COLORS.Low,
            "Moderate",
            RISK_COLORS.Moderate,
            "High",
            RISK_COLORS.High,
            RISK_COLORS["Very high"],
          ],
          "fill-opacity": ["case", ["boolean", ["feature-state", "selected"], false], 0.68, 0],
          "fill-color-transition": { duration: 450, delay: 0 },
          "fill-opacity-transition": { duration: 500, delay: 0 },
        },
      });
      map.addLayer({
        id: "risk-zones-outline",
        type: "line",
        source: "risk-zones",
        layout: { visibility: "none" },
        paint: {
          "line-color": [
            "case",
            ["boolean", ["feature-state", "selected"], false],
            "#0b7486",
            "#ffffff",
          ],
          "line-width": ["case", ["boolean", ["feature-state", "selected"], false], 2.8, 1.2],
          "line-opacity": 0.9,
          "line-width-transition": { duration: 220, delay: 0 },
        },
      });

      map.addSource("route-options", { type: "geojson", data: emptyFeatureCollection() });
      map.addSource("selected-route", { type: "geojson", data: emptyFeatureCollection() });
      map.addSource("flooded-route-segments", {
        type: "geojson",
        data: emptyFeatureCollection(),
      });
      map.addSource("route-indicator", { type: "geojson", data: emptyFeatureCollection() });
      map.addLayer({
        id: "route-options-casing",
        type: "line",
        source: "route-options",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": "#ffffff", "line-width": 7, "line-opacity": 0.8 },
      });
      map.addLayer({
        id: "route-options-line",
        type: "line",
        source: "route-options",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": "#789da8",
          "line-width": 3.5,
          "line-opacity": 0.48,
          "line-dasharray": [2, 1.4],
        },
      });
      map.addLayer({
        id: "selected-route-casing",
        type: "line",
        source: "selected-route",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": "#ffffff",
          "line-width": 10,
          "line-opacity": 0.96,
          "line-opacity-transition": { duration: 240, delay: 0 },
        },
      });
      map.addLayer({
        id: "selected-route-line",
        type: "line",
        source: "selected-route",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": "#0b7486",
          "line-width": 6,
          "line-opacity": 1,
          "line-opacity-transition": { duration: 240, delay: 0 },
        },
      });
      map.addLayer({
        id: "flooded-route-segments",
        type: "line",
        source: "flooded-route-segments",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": "#dc625d",
          "line-width": 6.5,
          "line-opacity": 0.95,
          "line-dasharray": [0.65, 0.8],
        },
      });
      map.addLayer({
        id: "route-indicator",
        type: "circle",
        source: "route-indicator",
        paint: {
          "circle-radius": 4.5,
          "circle-color": "#ffffff",
          "circle-stroke-width": 2.5,
          "circle-stroke-color": "#0b7486",
          "circle-opacity": 0.95,
        },
      });

      window.setTimeout(() => {
        if (map.getLayer("risk-zones-fill")) {
          map.setPaintProperty("risk-zones-fill", "fill-opacity", [
            "case",
            ["boolean", ["feature-state", "selected"], false],
            0.68,
            0.42,
          ]);
        }
      }, 120);

      map.on("mouseenter", "risk-zones-fill", () => {
        map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", "risk-zones-fill", () => {
        map.getCanvas().style.cursor = "";
      });
      map.on("click", "risk-zones-fill", (event) => {
        const properties = (event.features?.[0] as any)?.properties as ZoneProperties | undefined;
        if (properties) {
          if (selectedZoneIdRef.current) {
            map.setFeatureState(
              { source: "risk-zones", id: selectedZoneIdRef.current },
              { selected: false },
            );
          }
          selectedZoneIdRef.current = properties.id;
          map.setFeatureState({ source: "risk-zones", id: properties.id }, { selected: true });
          setSelectedZone({
            ...properties,
            score: Number(properties.score),
            depth: Number(properties.depth),
          });
        }
      });
      setMapLoaded(true);
    });

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const source = mapRef.current?.getSource("risk-zones") as mapboxgl.GeoJSONSource | undefined;
    source?.setData(zones as any);
    if (selectedZone) {
      const match = zones.features.find(
        (feature: any) => feature.properties.id === selectedZone.id,
      );
      if (match) setSelectedZone(match.properties);
    }
  }, [zones]);

  useEffect(() => {
    if (!mapLoaded) return;
    const map = mapRef.current;
    const controller = new AbortController();
    setRouteStatus("loading");
    setRouteError("");
    setSelectedRouteIndex(0);
    setNavigationActive(false);
    setNavigationStepIndex(0);

    const clearRoutes = () => {
      setDirectionRoutes([]);
      for (const sourceId of [
        "route-options",
        "selected-route",
        "flooded-route-segments",
        "route-indicator",
      ]) {
        (map?.getSource(sourceId) as mapboxgl.GeoJSONSource | undefined)?.setData(
          emptyFeatureCollection(),
        );
      }
    };
    const endpointKey = `${fromLocation.coordinates.join(",")}:${toLocation.coordinates.join(",")}`;
    if (routeEndpointsRef.current !== endpointKey) {
      clearRoutes();
      routeEndpointsRef.current = endpointKey;
    }

    if (
      fromLocation.coordinates[0] === toLocation.coordinates[0] &&
      fromLocation.coordinates[1] === toLocation.coordinates[1]
    ) {
      setRouteStatus("error");
      setRouteError("Choose two different locations to see available routes.");
      return;
    }

    const normalizeRoutes = (
      data: any,
      provenance: DirectionRoute["provenance"],
    ): DirectionRoute[] =>
      (data.routes || []).map((route: any) => {
        const steps = (route.legs || []).flatMap((leg: any) =>
          (leg.steps || []).map((step: any) => ({
            instruction:
              step.maneuver?.instruction ||
              step.instruction ||
              `Continue on ${step.name || "the route"}`,
            distance: Number(step.distance || 0),
            duration: Number(step.duration || 0),
            location: (step.maneuver?.location || route.geometry.coordinates[0]) as [
              number,
              number,
            ],
          })),
        );
        return {
          geometry: route.geometry,
          duration: Number(route.duration || 0),
          distance: Number(route.distance || 0),
          steps: steps.length
            ? steps
            : [
                {
                  instruction: `Continue to ${toLocation.name}`,
                  distance: Number(route.distance || 0),
                  duration: Number(route.duration || 0),
                  location: route.geometry.coordinates[0] as [number, number],
                },
              ],
          provenance,
        };
      });

    const requestRoutes = async (
      waypoints: [number, number][],
      provenance: DirectionRoute["provenance"],
    ) => {
      const points = [fromLocation.coordinates, ...waypoints, toLocation.coordinates];
      const coordinates = points.map((point) => point.join(",")).join(";");
      const response = await fetch(
        `https://api.mapbox.com/directions/v5/mapbox/driving/${coordinates}?alternatives=${waypoints.length === 0}&geometries=geojson&overview=full&steps=true&access_token=${MAPBOX_TOKEN}`,
        { signal: controller.signal },
      );
      if (!response.ok) throw new Error("Directions service is unavailable.");
      return normalizeRoutes(await response.json(), provenance);
    };

    const selectDisplayRoutes = (routes: DirectionRoute[]) => {
      const uniqueRoutes = new Map<string, DirectionRoute>();
      for (const route of routes) uniqueRoutes.set(geometrySignature(route), route);
      return rankRoutes([...uniqueRoutes.values()].map((route) => enrichRoute(route, zones))).slice(
        0,
        2,
      );
    };

    const fitBestRoute = (route: DirectionRoute) => {
      const allCoordinates = route.geometry.coordinates;
      const bounds = allCoordinates.reduce(
        (box, coordinate) => box.extend(coordinate),
        new mapboxgl.LngLatBounds(allCoordinates[0], allCoordinates[0]),
      );
      map?.fitBounds(bounds, {
        padding:
          window.innerWidth <= 780
            ? { top: 100, right: 40, bottom: 320, left: 40 }
            : { top: 110, right: 80, bottom: 180, left: 470 },
        maxZoom: 14,
        duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 1000,
      });
    };

    const searchRoutes = async () => {
      try {
        const directRoutes = await requestRoutes([], "direct");
        if (!directRoutes.length)
          throw new Error("No drivable route was found between these places.");

        let candidates = [...directRoutes];
        let displayedRoutes = selectDisplayRoutes(candidates);
        if (displayedRoutes[0]?.exposure > 0) {
          setRouteStatus("searching");
          const waypointSets = generateDetourWaypoints(displayedRoutes[0], zones);
          for (let index = 0; index < waypointSets.length; index += 2) {
            const batch = waypointSets.slice(index, index + 2);
            const results = await Promise.all(
              batch.map((waypoints) =>
                requestRoutes(waypoints, "detour").catch((error) => {
                  if (error.name === "AbortError") throw error;
                  return [];
                }),
              ),
            );
            candidates.push(...results.flat());
            displayedRoutes = selectDisplayRoutes(candidates);
            if (displayedRoutes[0]?.exposure === 0) break;
          }
        }

        if (controller.signal.aborted) return;
        const finalRoutes = selectDisplayRoutes(candidates);
        setDirectionRoutes(finalRoutes);
        setSelectedRouteIndex(0);
        setRouteStatus("ready");
        if (finalRoutes[0]) fitBestRoute(finalRoutes[0]);
      } catch (error: any) {
        if (error.name === "AbortError") return;
        clearRoutes();
        setRouteStatus("error");
        setRouteError(error.message || "We could not generate a route. Try nearby locations.");
      }
    };

    const timer = window.setTimeout(searchRoutes, 420);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [fromLocation, toLocation, mapLoaded, rainfall]);

  useEffect(() => {
    const map = mapRef.current;
    if (!mapLoaded || !map) return;
    const selectedRoute = routeOptions[selectedRouteIndex];
    const optionFeatures = routeOptions.map((route, index) => ({
      type: "Feature",
      properties: { index },
      geometry: route.geometry,
    }));
    (map.getSource("route-options") as mapboxgl.GeoJSONSource)?.setData({
      type: "FeatureCollection",
      features: optionFeatures,
    } as any);
    (map.getSource("selected-route") as mapboxgl.GeoJSONSource)?.setData(
      selectedRoute
        ? ({ type: "Feature", properties: {}, geometry: selectedRoute.geometry } as any)
        : emptyFeatureCollection(),
    );
    (map.getSource("flooded-route-segments") as mapboxgl.GeoJSONSource)?.setData({
      type: "FeatureCollection",
      features: (selectedRoute?.hazardSegments || []).map((segment) => ({
        type: "Feature",
        properties: {},
        geometry: { type: "LineString", coordinates: segment },
      })),
    } as any);
  }, [routeOptions, selectedRouteIndex, mapLoaded]);

  useEffect(() => {
    const map = mapRef.current;
    const route = routeOptions[selectedRouteIndex];
    if (!mapLoaded || !map || !route) return;
    const source = map.getSource("route-indicator") as mapboxgl.GeoJSONSource | undefined;
    const coordinates = route.geometry.coordinates;
    if (!source || coordinates.length < 2) return;

    const updatePoint = (coordinate: [number, number]) =>
      source.setData({
        type: "Feature",
        properties: {},
        geometry: { type: "Point", coordinates: coordinate },
      } as any);

    if (navigationActive) {
      const step = route.steps[navigationStepIndex];
      const coordinate = step?.location || coordinates[0];
      const nextCoordinate =
        route.steps[Math.min(navigationStepIndex + 1, route.steps.length - 1)]?.location ||
        coordinates[Math.min(1, coordinates.length - 1)];
      const bearing =
        (Math.atan2(nextCoordinate[0] - coordinate[0], nextCoordinate[1] - coordinate[1]) * 180) /
        Math.PI;
      updatePoint(coordinate);
      map.easeTo({
        center: coordinate,
        zoom: 15.7,
        pitch: 48,
        bearing,
        duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 850,
      });
      return;
    }

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      updatePoint(coordinates[0]);
      return;
    }

    let animationFrame = 0;
    const startedAt = performance.now();
    const animate = (time: number) => {
      const progress = ((time - startedAt) % 7000) / 7000;
      const position = progress * (coordinates.length - 1);
      const index = Math.min(coordinates.length - 2, Math.floor(position));
      const localProgress = position - index;
      const start = coordinates[index];
      const end = coordinates[index + 1];
      updatePoint([
        start[0] + (end[0] - start[0]) * localProgress,
        start[1] + (end[1] - start[1]) * localProgress,
      ]);
      animationFrame = requestAnimationFrame(animate);
    };
    animationFrame = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(animationFrame);
  }, [routeOptions, selectedRouteIndex, mapLoaded, navigationActive, navigationStepIndex]);

  useEffect(() => {
    setNavigationActive(false);
    setNavigationStepIndex(0);
  }, [fromLocation, toLocation, selectedRouteIndex]);

  useEffect(() => {
    const map = mapRef.current;
    if (!mapLoaded || !map) return;
    const riskVisibility = riskLayerVisible ? "visible" : "none";
    const routeVisibility = routeLayerVisible ? "visible" : "none";
    map.setLayoutProperty("risk-zones-fill", "visibility", riskVisibility);
    map.setLayoutProperty("risk-zones-outline", "visibility", riskVisibility);
    map.setLayoutProperty("route-options-line", "visibility", routeVisibility);
    map.setLayoutProperty("route-options-casing", "visibility", routeVisibility);
    map.setLayoutProperty("selected-route-line", "visibility", routeVisibility);
    map.setLayoutProperty("selected-route-casing", "visibility", routeVisibility);
    map.setLayoutProperty("flooded-route-segments", "visibility", routeVisibility);
    map.setLayoutProperty("route-indicator", "visibility", routeVisibility);
  }, [riskLayerVisible, routeLayerVisible, mapLoaded]);

  const locateUser = () => {
    navigator.geolocation?.getCurrentPosition(
      ({ coords }) =>
        mapRef.current?.flyTo({ center: [coords.longitude, coords.latitude], zoom: 14 }),
      () => mapRef.current?.flyTo({ center: [77.626, 12.963], zoom: 12.2 }),
    );
  };

  const useCurrentLocation = () => {
    setLocationError("");
    if (!navigator.geolocation) {
      setLocationError("Current location is not supported by this browser.");
      return;
    }

    setLocatingUser(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setFromLocation({
          name: "Current location",
          fullName: "Your current GPS location",
          coordinates: [coords.longitude, coords.latitude],
        });
        setLocatingUser(false);
      },
      (error) => {
        setLocatingUser(false);
        setLocationError(
          error.code === error.PERMISSION_DENIED
            ? "Location permission was denied. Allow access and try again."
            : "Your current location could not be detected. Try again.",
        );
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    );
  };

  const selectedNavigationRoute = routeOptions[selectedRouteIndex];
  const hasFloodAvoidingRoute = routeOptions[0]?.exposure === 0;
  const selectedRouteHasExposure = (selectedNavigationRoute?.exposure || 0) > 0;
  const navigationSteps = selectedNavigationRoute?.steps || [];
  const currentNavigationStep = navigationSteps[navigationStepIndex];
  const nextNavigationStep = navigationSteps[navigationStepIndex + 1];
  const navigationRemainingDistance = navigationSteps
    .slice(navigationStepIndex)
    .reduce((total, step) => total + step.distance, 0);
  const navigationRemainingDuration = navigationSteps
    .slice(navigationStepIndex)
    .reduce((total, step) => total + step.duration, 0);
  const navigationProgress =
    navigationSteps.length > 1 ? navigationStepIndex / (navigationSteps.length - 1) : 1;

  const startNavigation = () => {
    if (!selectedNavigationRoute || navigationSteps.length === 0) return;
    setRoutePlannerExpanded(true);
    setNavigationStepIndex(0);
    setNavigationActive(true);
    setRouteLayerVisible(true);
    setSelectedZone(null);
  };

  const stopNavigation = () => {
    setNavigationActive(false);
    setNavigationStepIndex(0);
    const route = routeOptions[selectedRouteIndex];
    if (!route || !mapRef.current) return;
    const bounds = route.geometry.coordinates.reduce(
      (box, coordinate) => box.extend(coordinate),
      new mapboxgl.LngLatBounds(route.geometry.coordinates[0], route.geometry.coordinates[0]),
    );
    mapRef.current.fitBounds(bounds, {
      padding:
        window.innerWidth <= 780
          ? { top: 90, right: 35, bottom: 270, left: 35 }
          : { top: 100, right: 70, bottom: 160, left: 460 },
      maxZoom: 14,
      duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 850,
    });
  };

  const advanceNavigation = () => {
    if (navigationStepIndex >= navigationSteps.length - 1) {
      stopNavigation();
      return;
    }
    setNavigationStepIndex((index) => index + 1);
  };

  return (
    <main className={`app-shell ${navigationActive ? "navigation-active" : ""}`}>
      <header className="topbar">
        <button
          className="mobile-menu"
          onClick={() => setSidebarOpen(true)}
          aria-label="Open dashboard"
        >
          <Menu size={20} />
        </button>
        <a className="brand" href="#" aria-label="Hydromap home">
          <AppLogo />
          <div>
            <span>HYDROMAP</span>
            <small>Urban flood intelligence</small>
          </div>
        </a>
        <div className="topbar-status">
          <span className="status-dot" />
          <span>Simulation active</span>
          <span className="status-time">Updated 2 min ago</span>
        </div>
        <button className="city-button">
          <MapPin size={15} />
          Bengaluru
          <ChevronDown size={14} />
        </button>
      </header>

      <aside className={`sidebar ${sidebarOpen ? "sidebar-open" : ""}`}>
        <div className="mobile-sidebar-head">
          <span>Flood dashboard</span>
          <button onClick={() => setSidebarOpen(false)} aria-label="Close dashboard">
            <X size={19} />
          </button>
        </div>

        <section className="weather-summary">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Current conditions</p>
              <h2>Rainfall overview</h2>
            </div>
            <div className="weather-icon">
              <CloudRain size={21} />
            </div>
          </div>
          <div className="rainfall-value">
            <strong>{rainfall}</strong>
            <div>
              <span>mm/hr</span>
              <small>{rainfallLevel} rainfall</small>
            </div>
          </div>
          <p className="rainfall-explanation">
            mm/hr means the amount of rain falling in one hour.
          </p>
          <RainChart rainfall={rainfall} />
          <div className={`simulation-control intensity-${rainfallTone}`}>
            <div className="simulation-header">
              <div className="simulation-icon">
                <CloudRain size={17} />
              </div>
              <div>
                <label htmlFor="rainfall">Rainfall simulator</label>
                <small>Adjust forecast intensity</small>
              </div>
              <span className="simulation-value">
                <strong>{rainfall}</strong>
                <small>mm/h</small>
              </span>
            </div>
            <div className="simulation-status">
              <span className="intensity-pill">
                <i />
                {rainfallLevel}
              </span>
              <span>{highRiskCount} high-risk zones</span>
            </div>
            <input
              id="rainfall"
              type="range"
              min="0"
              max="80"
              value={rainfall}
              onChange={(event) => setRainfall(Number(event.target.value))}
              style={{ "--range-progress": `${(rainfall / 80) * 100}%` } as React.CSSProperties}
            />
            <div className="range-labels">
              <span>Light</span>
              <span>Moderate</span>
              <span>Heavy</span>
              <span>Extreme</span>
            </div>
            <div className="simulated-note" aria-live="polite">
              <Compass size={13} />
              <span>Simulated forecast: risk zones and routes recalculate automatically</span>
            </div>
          </div>
        </section>

        <section className="risk-summary">
          <div className="section-title-row">
            <div>
              <p className="eyebrow">Live overview</p>
              <h2>High-risk locations</h2>
            </div>
            <span className="count-badge">{highRiskCount}</span>
          </div>
          <p className="list-preview">
            {showAllAreas
              ? `Showing all ${HOTSPOTS.length} monitored areas`
              : `Top 3 of ${HOTSPOTS.length} monitored areas by flood-risk score`}
            {" · "}Change vs baseline uses percentage points at 0 mm/hr.
          </p>
          <div className="hotspot-list">
            {(showAllAreas ? HOTSPOTS : HOTSPOTS.slice(0, 3)).map((spot, index) => {
              const score = Math.min(99, Math.round(spot.base + rainfall * 0.28));
              const baselineScore = Math.min(99, Math.round(spot.base));
              const changeFromBaseline = score - baselineScore;
              const risk = getRisk(score);
              return (
                <button
                  className="hotspot"
                  key={spot.name}
                  onClick={() => {
                    mapRef.current?.flyTo({
                      center: spot.coordinates as [number, number],
                      zoom: 14,
                    });
                    setSidebarOpen(false);
                  }}
                >
                  <span className="hotspot-rank">0{index + 1}</span>
                  <span className="hotspot-copy">
                    <strong>{spot.name}</strong>
                    <small>
                      {spot.area} · {score}% risk
                    </small>
                  </span>
                  <span
                    className="hotspot-change"
                    style={{ color: RISK_COLORS[risk] }}
                    aria-label={`${changeFromBaseline} percentage points change versus baseline`}
                  >
                    <strong>
                      {changeFromBaseline > 0 ? "+" : ""}
                      {changeFromBaseline} pts
                    </strong>
                    <small>vs baseline</small>
                  </span>
                  <ChevronRight size={16} />
                </button>
              );
            })}
          </div>
          <button
            className="view-all"
            onClick={() => setShowAllAreas((visible) => !visible)}
            aria-expanded={showAllAreas}
          >
            {showAllAreas ? "Show top 3 only" : `View all ${HOTSPOTS.length} monitored areas`}
            {showAllAreas ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </button>
        </section>
      </aside>

      {sidebarOpen && (
        <button
          className="sidebar-scrim"
          onClick={() => setSidebarOpen(false)}
          aria-label="Close dashboard"
        />
      )}

      <section className="map-area" aria-label="Interactive flood risk map">
        <div ref={mapContainer} className="map-container" />
        {!mapLoaded && (
          <div className="map-loader">
            <span />
            Loading flood map
          </div>
        )}

        <div className="map-title-card">
          <div>
            <p className="eyebrow">Bengaluru urban area</p>
            <h1>Flood risk map</h1>
          </div>
          <span className="sim-label">SIMULATED</span>
        </div>

        <div className="map-actions">
          <button onClick={locateUser} aria-label="Go to my location" title="Go to my location">
            <LocateFixed size={18} />
          </button>
          <div className="layer-control">
            <button
              className={layersOpen ? "active" : ""}
              onClick={() => setLayersOpen(!layersOpen)}
              aria-label="Map layers"
              title="Map layers"
            >
              <Layers3 size={18} />
            </button>
            {layersOpen && (
              <div className="layer-popover">
                <strong>Map layers</strong>
                <div className="default-map-layer">
                  <span>Street map</span>
                  <small>Default map</small>
                </div>
                <label>
                  <input
                    type="checkbox"
                    checked={riskLayerVisible}
                    onChange={(event) => setRiskLayerVisible(event.target.checked)}
                  />{" "}
                  Flood-risk hex overlay
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={routeLayerVisible}
                    onChange={(event) => setRouteLayerVisible(event.target.checked)}
                  />{" "}
                  Route overlays
                </label>
                <small>Risk overlays are simulated; road routes are live.</small>
              </div>
            )}
          </div>
        </div>

        {riskLayerVisible && (
          <div className="legend">
            <span>Simulated flood risk</span>
            {(Object.entries(RISK_COLORS) as [Risk, string][]).map(([risk, color]) => (
              <div key={risk}>
                <i style={{ background: color }} />
                {risk}
              </div>
            ))}
          </div>
        )}

        {selectedZone && riskLayerVisible && (
          <div className="zone-card">
            <button
              className="zone-close"
              onClick={() => {
                if (selectedZoneIdRef.current) {
                  mapRef.current?.setFeatureState(
                    { source: "risk-zones", id: selectedZoneIdRef.current },
                    { selected: false },
                  );
                }
                selectedZoneIdRef.current = null;
                setSelectedZone(null);
              }}
              aria-label="Close zone details"
            >
              <X size={16} />
            </button>
            <p className="eyebrow">Selected flood zone</p>
            <h3>{selectedZone.name}</h3>
            <span className="zone-code">{selectedZone.id}</span>
            <div className="zone-stats">
              <div>
                <span>Risk level</span>
                <strong style={{ color: RISK_COLORS[selectedZone.risk] }}>
                  {selectedZone.risk}
                </strong>
              </div>
              <div>
                <span>Risk score</span>
                <strong>{selectedZone.score}%</strong>
              </div>
              <div>
                <span>Estimated water depth</span>
                <strong>{selectedZone.depth} cm</strong>
              </div>
            </div>
            <p className="risk-score-explanation">
              The percentage is a model score for comparing areas, not a guaranteed probability
              of flooding.
            </p>
            <div className="zone-advice">
              <AlertTriangle size={15} />
              Avoid low-lying roads during peak rainfall.
            </div>
          </div>
        )}

        <div
          className={`route-planner ${navigationActive ? "navigation-panel" : ""} ${
            !navigationActive && !routePlannerExpanded ? "route-planner-collapsed" : ""
          }`}
        >
          {!navigationActive && (
            <button
              className="route-panel-toggle"
              onClick={() => setRoutePlannerExpanded((expanded) => !expanded)}
              aria-expanded={routePlannerExpanded}
              aria-label={routePlannerExpanded ? "Collapse route planner" : "Expand route planner"}
            >
              <span className="route-panel-grip" aria-hidden="true" />
              <span className="route-panel-toggle-copy">
                <span className="compact-route-location">
                  <small>From</small>
                  <strong>{fromLocation.name}</strong>
                </span>
                <ChevronRight size={13} />
                <span className="compact-route-location">
                  <small>To</small>
                  <strong>{toLocation.name}</strong>
                </span>
                <span className="compact-route-go">Go</span>
              </span>
              {routePlannerExpanded ? <ChevronDown size={17} /> : <ChevronUp size={17} />}
            </button>
          )}
          <div className="route-planner-content">
            {navigationActive && currentNavigationStep ? (
              <>
                <div className="navigation-instruction">
                  <div className="navigation-turn-icon">
                    {navigationStepIndex === navigationSteps.length - 1 ? (
                      <MapPin size={24} />
                    ) : (
                      <ArrowUp size={25} />
                    )}
                  </div>
                  <div>
                    <p className="eyebrow">
                      Step {navigationStepIndex + 1} of {navigationSteps.length}
                    </p>
                    <h2>{currentNavigationStep.instruction}</h2>
                  </div>
                  <button onClick={stopNavigation} aria-label="End navigation">
                    <X size={18} />
                  </button>
                </div>
                <div className="navigation-progress" aria-hidden="true">
                  <span style={{ width: `${navigationProgress * 100}%` }} />
                </div>
                {selectedRouteHasExposure && (
                  <div className="navigation-risk-warning" role="status">
                    <AlertTriangle size={14} />
                    Route includes simulated high-risk sections
                  </div>
                )}
                <div className="navigation-summary">
                  <div>
                    <strong>{Math.max(1, Math.round(navigationRemainingDuration / 60))} min</strong>
                    <span>
                      {navigationRemainingDistance >= 1000
                        ? `${(navigationRemainingDistance / 1000).toFixed(1)} km`
                        : `${Math.round(navigationRemainingDistance)} m`}{" "}
                      remaining
                    </span>
                  </div>
                  <div className="navigation-next">
                    <span>{nextNavigationStep ? "Then" : "Destination"}</span>
                    <strong>
                      {nextNavigationStep?.instruction || `Arrive at ${toLocation.name}`}
                    </strong>
                  </div>
                  <button className="navigation-next-button" onClick={advanceNavigation}>
                    {navigationStepIndex === navigationSteps.length - 1 ? (
                      <>
                        <X size={16} /> Finish
                      </>
                    ) : (
                      <>
                        <SkipForward size={16} /> Next
                      </>
                    )}
                  </button>
                </div>
                <p className="navigation-simulation-note">
                  {selectedRouteHasExposure ? "Lowest-exposure available" : "Flood-avoiding"}{" "}
                  preview ·
                  Advance steps to simulate progress
                </p>
              </>
            ) : (
              <>
                <div className="route-heading">
                  <div className="route-heading-icon">
                    <Route size={19} />
                  </div>
                  <div>
                    <p className="eyebrow">Safer navigation</p>
                    <h2>Plan your route</h2>
                  </div>
                </div>
                <div className="route-fields">
                  <span className="route-line-decor">
                    <i />
                    <i />
                  </span>
                  <LocationSearch
                    label="From"
                    value={fromLocation}
                    onSelect={(location) => {
                      setLocationError("");
                      setFromLocation(location);
                    }}
                    onUseCurrentLocation={useCurrentLocation}
                    locating={locatingUser}
                  />
                  <LocationSearch label="To" value={toLocation} onSelect={setToLocation} />
                </div>
                {locationError && (
                  <div className="location-error" role="alert">
                    <AlertTriangle size={13} />
                    <span>{locationError}</span>
                  </div>
                )}
                {routeStatus === "loading" && (
                  <div className="route-feedback route-loading">
                    <LoaderCircle size={15} />
                    <span>
                      <strong>Finding available routes</strong>
                      <small>Checking road geometry and flood exposure…</small>
                    </span>
                  </div>
                )}
                {routeStatus === "searching" && (
                  <div className="route-feedback route-loading" aria-live="polite">
                    <LoaderCircle size={15} />
                    <span>
                      <strong>Searching for a flood-avoiding route</strong>
                      <small>Testing road detours around simulated high-risk zones…</small>
                    </span>
                  </div>
                )}
                {routeStatus === "error" && (
                  <div className="route-feedback route-error">
                    <AlertTriangle size={15} />
                    <span>
                      <strong>Route unavailable</strong>
                      <small>{routeError}</small>
                    </span>
                  </div>
                )}
                {routeStatus === "ready" && (
                  <div className="route-options">
                    {!hasFloodAvoidingRoute && (
                      <div className="route-fallback-warning" aria-live="polite">
                        <AlertTriangle size={16} />
                        <span>
                          <strong>No flood-avoiding route found</strong>
                          <small>
                            Showing the lowest-exposure route. Red sections cross simulated
                            high-risk zones.
                          </small>
                        </span>
                      </div>
                    )}
                    {routeOptions.map((route, index) => {
                      const floodAvoiding = route.exposure === 0;
                      const bestFallback = index === 0 && !hasFloodAvoidingRoute;
                      return (
                        <button
                          key={`${route.distance}-${index}`}
                          className={selectedRouteIndex === index ? "selected" : ""}
                          onClick={() => setSelectedRouteIndex(index)}
                        >
                          {floodAvoiding ? (
                            <ShieldCheck size={18} />
                          ) : bestFallback ? (
                            <AlertTriangle size={18} />
                          ) : (
                            <Navigation size={18} />
                          )}
                          <span>
                            <strong>
                              {floodAvoiding
                                ? "Flood-avoiding route"
                                : bestFallback
                                  ? "Lowest-exposure available"
                                  : "Alternative route"}
                            </strong>
                            <small>
                              <Clock3 size={10} />
                              {Math.round(route.duration / 60)} min ·{" "}
                              {(route.distance / 1000).toFixed(1)} km ·{" "}
                              {floodAvoiding
                                ? "No high-risk exposure"
                                : `${route.exposure}% high-risk exposure`}
                            </small>
                          </span>
                          {floodAvoiding ? (
                            <i>Flood-avoiding</i>
                          ) : bestFallback ? (
                            <i className="fallback-badge">{route.exposure}% exposure</i>
                          ) : route.exposure > 15 ? (
                            <AlertTriangle size={15} className="route-warning" />
                          ) : null}
                        </button>
                      );
                    })}
                    {selectedRouteHasExposure && (
                      <div className="route-start-warning" role="alert">
                        <AlertTriangle size={16} />
                        <span>
                          <strong>High-risk zone ahead</strong>
                          <small>
                            This route has {selectedNavigationRoute?.exposure}% simulated high-risk
                            exposure. Review the red route sections before starting.
                          </small>
                        </span>
                      </div>
                    )}
                    <button
                      className={`start-route-button ${selectedRouteHasExposure ? "fallback-start" : ""}`}
                      onClick={startNavigation}
                      disabled={navigationSteps.length === 0}
                    >
                      <Play size={16} fill="currentColor" />
                      {selectedRouteHasExposure ? "Start lowest-exposure route" : "Start route"}
                    </button>
                    <p className="route-source-note">
                      Live road routes · Flood avoidance uses simulated risk zones
                    </p>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </section>
    </main>
  );
}
