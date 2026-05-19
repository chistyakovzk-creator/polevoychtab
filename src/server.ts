import express from "express";
import cors from "cors";
import { z } from "zod";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { XMLParser } from "fast-xml-parser";
import type { User } from "./types.js";
import { store } from "./store.js";

const app = express();
app.use(cors());
app.use(express.json({ limit: "2mb" }));
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.resolve(__dirname, "../public");
app.use(express.static(publicDir));

const VOLOGDA_BOUNDS = {
  minLat: 58.0,
  maxLat: 61.8,
  minLng: 35.0,
  maxLng: 46.5
};

function isWithinVologda(lat: number, lng: number): boolean {
  return (
    lat >= VOLOGDA_BOUNDS.minLat &&
    lat <= VOLOGDA_BOUNDS.maxLat &&
    lng >= VOLOGDA_BOUNDS.minLng &&
    lng <= VOLOGDA_BOUNDS.maxLng
  );
}

const polygonSchema = z
  .array(
    z.object({
      lat: z.number(),
      lng: z.number()
    })
  )
  .min(3);

const APARTMENTS_PER_ENTRANCE_ESTIMATE = 18;
const MOSMAP_API_KEY = (process.env.MOSMAP_API_KEY || "").trim();
const NASHDOM_REGION_ID_VOLOGDA = "35";
const RESIDENTIAL_BUILDING_TYPES = new Set([
  "apartments",
  "residential",
  "house",
  "detached",
  "semidetached_house",
  "terrace",
  "dormitory",
  "yes"
]);

function parsePositiveNumber(value: unknown): number | null {
  const parsed = typeof value === "string" || typeof value === "number" ? Number(value) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function transliterateRuToSlug(input: string): string {
  const map: Record<string, string> = {
    а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y",
    к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f",
    х: "h", ц: "c", ч: "ch", ш: "sh", щ: "sch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya"
  };
  return input
    .toLowerCase()
    .replace(/ё/g, "е")
    .split("")
    .map((ch) => map[ch] ?? ch)
    .join("")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function normalizeStreet(street: string): string {
  return street
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/\b(улица|ул\.?|проспект|пр-кт\.?|переулок|пер\.?|набережная|наб\.?|микрорайон|мкр\.?)\b/g, "")
    .replace(/[^a-zа-я0-9]+/gi, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function normalizeHouseNumber(house: string): string {
  return house.toLowerCase().replace(/\s+/g, "").replace(/[^a-zа-я0-9/-]/gi, "");
}

function extractHouseNumber(address: string): string {
  const m = address.match(/(?:д\.?|дом)\s*([0-9]+[a-zа-я0-9/-]*)/i);
  return m ? normalizeHouseNumber(m[1]) : "";
}

function extractStreetPart(address: string): string {
  const m = address.match(/(?:ул\.?|улица|пр-кт\.?|проспект|пер\.?|переулок|наб\.?|набережная|мкр\.?|микрорайон)\s*([^,]+)/i);
  return normalizeStreet(m ? m[1] : address);
}

function addressKey(street: string, house: string): string {
  return `${normalizeStreet(street)}|${normalizeHouseNumber(house)}`;
}

function isResidentialBuilding(tags: Record<string, string> | undefined): boolean {
  const buildingType = String(tags?.building || "").trim();
  return RESIDENTIAL_BUILDING_TYPES.has(buildingType);
}

function estimateEntrancesByType(tags: Record<string, string> | undefined): number {
  const buildingType = String(tags?.building || "").trim();
  if (buildingType === "apartments" || buildingType === "residential" || buildingType === "dormitory") return 2;
  return 1;
}

function estimateApartmentsByTags(tags: Record<string, string> | undefined, entrances: number): number {
  const flats = parsePositiveNumber(tags?.["building:flats"] ?? tags?.apartments);
  if (flats) return Math.round(flats);
  const buildingType = String(tags?.building || "").trim();
  if (buildingType === "house" || buildingType === "detached") return 1;
  if (buildingType === "semidetached_house") return 2;
  if (buildingType === "terrace") return 4;

  const levels = parsePositiveNumber(tags?.["building:levels"]);
  if (levels && entrances > 0) return Math.max(6, Math.round(entrances * Math.max(2, levels * 2)));
  if (levels) return Math.max(6, Math.round(levels * 4));
  return Math.max(1, Math.round(Math.max(1, entrances) * APARTMENTS_PER_ENTRANCE_ESTIMATE));
}

async function fetchOsmBuildingStats(polygon: Array<{ lat: number; lng: number }>) {
  const polyString = polygon.map((point) => `${point.lat} ${point.lng}`).join(" ");
  const query = `
[out:json][timeout:25];
(
  way["building"](poly:"${polyString}");
  relation["building"](poly:"${polyString}");
  node["entrance"](poly:"${polyString}");
);
out tags;
`;

  const endpoints = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.openstreetmap.ru/api/interpreter"
  ];

  for (const endpoint of endpoints) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body: query,
        signal: controller.signal
      });
      if (!response.ok) {
        continue;
      }
      const data = (await response.json()) as { elements?: Array<{ type: string; tags?: Record<string, string> }> };
      const elements = data.elements ?? [];

      const buildings = elements.filter(
        (element) => (element.type === "way" || element.type === "relation") && isResidentialBuilding(element.tags)
      );
      const entranceNodes = elements.filter((element) => element.type === "node");

      const entrancesFromTags = buildings.reduce((acc, element) => {
        const parsed = parsePositiveNumber(element.tags?.entrances);
        return parsed ? acc + parsed : acc;
      }, 0);

      const estimatedFromType = buildings.reduce((acc, element) => {
        return acc + estimateEntrancesByType(element.tags);
      }, 0);

      const entrances = entranceNodes.length > 0 ? entranceNodes.length : Math.max(entrancesFromTags, estimatedFromType);
      const apartmentsEstimated = buildings.reduce((acc, element) => {
        const ownEntrances = parsePositiveNumber(element.tags?.entrances) ?? estimateEntrancesByType(element.tags);
        return acc + estimateApartmentsByTags(element.tags, ownEntrances);
      }, 0);
      return {
        houses: buildings.length,
        entrances,
        apartments:
          apartmentsEstimated > 0
            ? apartmentsEstimated
            : Math.max(1, Math.round(entrances * APARTMENTS_PER_ENTRANCE_ESTIMATE)),
        source: "osm_overpass"
      };
    } finally {
      clearTimeout(timeout);
    }
  }
  const mapApiStats = await fetchOsmMapApiStats(polygon);
  if (mapApiStats) {
    return mapApiStats;
  }
  throw new Error("All OSM channels failed");
}

async function extractOsmAddressesInPolygon(polygon: Array<{ lat: number; lng: number }>) {
  const polyString = polygon.map((point) => `${point.lat} ${point.lng}`).join(" ");
  const query = `
[out:json][timeout:25];
(
  way["building"]["addr:street"]["addr:housenumber"](poly:"${polyString}");
  relation["building"]["addr:street"]["addr:housenumber"](poly:"${polyString}");
);
out tags;
`;
  const endpoints = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.openstreetmap.ru/api/interpreter"
  ];
  for (const endpoint of endpoints) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body: query,
        signal: controller.signal
      });
      if (!response.ok) continue;
      const data = (await response.json()) as { elements?: Array<{ tags?: Record<string, string> }> };
      const items = (data.elements ?? [])
        .map((el) => ({
          street: String(el.tags?.["addr:street"] || "").trim(),
          house: String(el.tags?.["addr:housenumber"] || "").trim(),
          city: String(el.tags?.["addr:city"] || "").trim()
        }))
        .filter((it) => it.street && it.house);
      if (items.length) return items;
    } finally {
      clearTimeout(timeout);
    }
  }
  return [];
}

type NashdomEntry = { url: string; address: string; key: string };

function parseNashdomListEntries(html: string): NashdomEntry[] {
  const results: NashdomEntry[] = [];
  const regex = /<a[^>]+href="(\/building\/d-[^"]+|https:\/\/nashdom\.info\/building\/d-[^"]+)"[^>]*>([^<]+)<\/a>/gi;
  let m: RegExpExecArray | null = regex.exec(html);
  while (m) {
    const url = m[1].startsWith("http") ? m[1] : `https://nashdom.info${m[1]}`;
    const address = m[2].replace(/\s+/g, " ").trim();
    const key = addressKey(extractStreetPart(address), extractHouseNumber(address));
    if (key !== "|" && key.length > 2) results.push({ url, address, key });
    m = regex.exec(html);
  }
  return results;
}

function parseNashdomBuildingStats(html: string) {
  const compact = html.replace(/\s+/g, " ");
  const extractCellNumber = (labelRegex: RegExp): number => {
    const row =
      compact.match(new RegExp(`<tr[^>]*>\\s*<t[dh][^>]*>\\s*${labelRegex.source}\\s*<\\/t[dh]>\\s*<t[dh][^>]*>\\s*([^<]+)`, "i")) ||
      compact.match(new RegExp(`${labelRegex.source}[^0-9]{0,40}(\\d{1,6})`, "i"));
    const raw = row?.[1] ?? "";
    const val = Number(String(raw).replace(/[^\d]/g, ""));
    return Number.isFinite(val) && val > 0 ? val : 0;
  };
  const apartments = extractCellNumber(/Количество\s+жилых\s+помещений/);
  const entrances = extractCellNumber(/Количество\s+подъездов/);
  const levels = extractCellNumber(/Количество\s+этажей/);
  const apartmentsNormalized =
    apartments > 0 ? apartments : entrances > 0 && levels > 0 ? Math.max(entrances * levels * 2, entrances * 12) : 0;
  return {
    apartments: apartmentsNormalized,
    entrances: entrances > 0 ? entrances : 0
  };
}

async function fetchNashdomBuildingStats(polygon: Array<{ lat: number; lng: number }>) {
  const osmAddresses = await extractOsmAddressesInPolygon(polygon);
  if (!osmAddresses.length) return null;
  const cityRaw = osmAddresses.find((a) => a.city)?.city || "Вологда";
  const citySlug = `${transliterateRuToSlug(cityRaw)}-1`;
  const listUrls = [
    `https://nashdom.info/building/${NASHDOM_REGION_ID_VOLOGDA}/${citySlug}`,
    `https://nashdom.info/building/${NASHDOM_REGION_ID_VOLOGDA}`
  ];

  const allEntries: NashdomEntry[] = [];
  for (const listUrl of listUrls) {
    try {
      const response = await fetch(listUrl);
      if (!response.ok) continue;
      const html = await response.text();
      allEntries.push(...parseNashdomListEntries(html));
      if (allEntries.length > 1500) break;
    } catch (_error) {}
  }
  if (!allEntries.length) return null;

  const byKey = new Map<string, NashdomEntry[]>();
  allEntries.forEach((entry) => {
    if (!byKey.has(entry.key)) byKey.set(entry.key, []);
    byKey.get(entry.key)?.push(entry);
  });

  const matchedUrls = new Set<string>();
  for (const addr of osmAddresses) {
    const key = addressKey(addr.street, addr.house);
    const matches = byKey.get(key) || [];
    matches.forEach((m) => matchedUrls.add(m.url));
    if (matchedUrls.size >= 250) break;
  }
  if (!matchedUrls.size) return null;

  const statsByAddressKey = new Map<string, { entrances: number; apartments: number }>();
  const urlToKey = new Map<string, string>();
  allEntries.forEach((entry) => {
    if (matchedUrls.has(entry.url)) urlToKey.set(entry.url, entry.key);
  });

  for (const url of matchedUrls) {
    const key = urlToKey.get(url);
    if (!key) continue;
    try {
      const response = await fetch(url);
      if (!response.ok) continue;
      const html = await response.text();
      const stats = parseNashdomBuildingStats(html);
      const prev = statsByAddressKey.get(key);
      if (!prev) {
        statsByAddressKey.set(key, stats);
      } else {
        const pick =
          stats.apartments > 0 && (prev.apartments === 0 || stats.apartments < prev.apartments) ? stats : prev;
        statsByAddressKey.set(key, {
          entrances: pick.entrances > 0 ? pick.entrances : Math.max(prev.entrances, stats.entrances),
          apartments: pick.apartments
        });
      }
    } catch (_error) {}
  }
  const houses = statsByAddressKey.size;
  if (houses === 0) return null;
  let totalEntrances = 0;
  let totalApartments = 0;
  for (const stats of statsByAddressKey.values()) {
    totalEntrances += stats.entrances;
    totalApartments += stats.apartments;
  }
  return {
    houses,
    entrances: Math.max(0, totalEntrances),
    apartments: Math.max(0, totalApartments),
    source: "nashdom"
  };
}

function extractNumericField(obj: Record<string, unknown>, keys: string[]): number {
  for (const key of keys) {
    const parsed = parsePositiveNumber(obj[key]);
    if (parsed) return Math.round(parsed);
  }
  return 0;
}

async function fetchMosmapBuildingStats(polygon: Array<{ lat: number; lng: number }>) {
  if (!MOSMAP_API_KEY) return null;
  const osmAddresses = await extractOsmAddressesInPolygon(polygon);
  if (!osmAddresses.length) return null;

  const uniqueAddresses = Array.from(
    new Set(
      osmAddresses
        .map((addr) => `${addr.city || "Вологда"}, ${addr.street}, ${addr.house}`)
        .map((s) => s.replace(/\s+/g, " ").trim())
    )
  ).slice(0, 120);

  let houses = 0;
  let entrances = 0;
  let apartments = 0;

  for (const address of uniqueAddresses) {
    try {
      const url = `https://mosmap.ru/api/api_geocoder.php?${new URLSearchParams({
        apikey: MOSMAP_API_KEY,
        address
      }).toString()}`;
      const response = await fetch(url, { headers: { Accept: "application/json" } });
      if (!response.ok) continue;
      const payload = (await response.json()) as unknown;
      const item =
        Array.isArray(payload) && payload.length > 0
          ? (payload[0] as Record<string, unknown>)
          : payload && typeof payload === "object" && Array.isArray((payload as { result?: unknown[] }).result)
            ? (((payload as { result?: unknown[] }).result || [])[0] as Record<string, unknown>)
            : (payload as Record<string, unknown>);
      if (!item || Array.isArray((item as { errors?: unknown }).errors)) continue;

      const houseEntrances = extractNumericField(item, ["building_entrances", "entrances", "podiezd"]);
      const houseApartments = extractNumericField(item, ["building_flats", "flats", "apartments", "kvartir"]);
      if (houseEntrances <= 0 && houseApartments <= 0) continue;
      houses += 1;
      entrances += houseEntrances;
      apartments += houseApartments;
    } catch (_error) {}
  }

  if (houses === 0) return null;
  return {
    houses,
    entrances,
    apartments,
    source: "mosmap"
  };
}

async function fetchMosmapByAddress(address: string) {
  if (!MOSMAP_API_KEY) return null;
  try {
    const url = `https://mosmap.ru/api/api_geocoder.php?${new URLSearchParams({
      apikey: MOSMAP_API_KEY,
      address
    }).toString()}`;
    const response = await fetch(url, { headers: { Accept: "application/json" } });
    if (!response.ok) return null;
    const payload = (await response.json()) as unknown;
    const item =
      Array.isArray(payload) && payload.length > 0
        ? (payload[0] as Record<string, unknown>)
        : payload && typeof payload === "object" && Array.isArray((payload as { result?: unknown[] }).result)
          ? (((payload as { result?: unknown[] }).result || [])[0] as Record<string, unknown>)
          : (payload as Record<string, unknown>);
    if (!item || Array.isArray((item as { errors?: unknown }).errors)) return null;
    return {
      entrances: extractNumericField(item, ["building_entrances", "entrances", "podiezd"]),
      apartments: extractNumericField(item, ["building_flats", "flats", "apartments", "kvartir"]),
      levels: extractNumericField(item, ["building_levels", "levels", "floors", "etaj"]),
      yearBuilt: extractNumericField(item, ["building_year", "year", "year_built"])
    };
  } catch (_error) {
    return null;
  }
}

async function fetchBuildingFeaturesInPolygon(polygon: Array<{ lat: number; lng: number }>) {
  const polyString = polygon.map((point) => `${point.lat} ${point.lng}`).join(" ");
  const query = `
[out:json][timeout:25];
(
  way["building"](poly:"${polyString}");
);
out tags center geom 300;
`;
  const endpoints = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.openstreetmap.ru/api/interpreter"
  ];
  for (const endpoint of endpoints) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body: query,
        signal: controller.signal
      });
      if (!response.ok) continue;
      const data = (await response.json()) as {
        elements?: Array<{
          id?: number;
          tags?: Record<string, string>;
          center?: { lat: number; lon: number };
          geometry?: Array<{ lat: number; lon: number }>;
        }>;
      };
      const buildings = (data.elements ?? [])
        .filter((el) => Array.isArray(el.geometry) && el.geometry.length >= 3)
        .slice(0, 220);
      const features = [];
      for (const item of buildings) {
        const tags = item.tags || {};
        const street = String(tags["addr:street"] || "").trim();
        const house = String(tags["addr:housenumber"] || "").trim();
        const city = String(tags["addr:city"] || "Вологда").trim();
        const address = street && house ? `${city}, ${street}, ${house}` : "";
        const mos = address ? await fetchMosmapByAddress(address) : null;
        features.push({
          type: "Feature",
          properties: {
            id: item.id || null,
            address: address || "Адрес не определен",
            entrances: mos?.entrances || 0,
            apartments: mos?.apartments || 0,
            levels: mos?.levels || 0,
            yearBuilt: mos?.yearBuilt || 0,
            source: mos ? "mosmap" : "osm"
          },
          geometry: {
            type: "Polygon",
            coordinates: [item.geometry!.map((p) => [Number(p.lon), Number(p.lat)])]
          }
        });
      }
      return {
        type: "FeatureCollection",
        features
      };
    } finally {
      clearTimeout(timeout);
    }
  }
  return { type: "FeatureCollection", features: [] };
}

function asArray<T>(value: T | T[] | undefined): T[] {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

function computeBoundingBox(polygon: Array<{ lat: number; lng: number }>) {
  const lats = polygon.map((point) => point.lat);
  const lngs = polygon.map((point) => point.lng);
  return {
    minLat: Math.min(...lats),
    maxLat: Math.max(...lats),
    minLng: Math.min(...lngs),
    maxLng: Math.max(...lngs)
  };
}

function parseOsmXmlStats(xml: string) {
  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "" });
  const parsed = parser.parse(xml) as {
    osm?: {
      node?: unknown;
      way?: unknown;
      relation?: unknown;
    };
  };
  if (!parsed.osm) return { houses: 0, entrances: 0, apartments: 0 };

  const nodes = asArray(parsed.osm.node as Array<{ tag?: unknown }> | { tag?: unknown });
  const ways = asArray(parsed.osm.way as Array<{ tag?: unknown }> | { tag?: unknown });
  const relations = asArray(parsed.osm.relation as Array<{ tag?: unknown }> | { tag?: unknown });
  const buildingEntities = [...ways, ...relations];

  const residentialEntities = buildingEntities.filter((entity) => {
    const tagsArray = asArray(
      (entity as { tag?: unknown }).tag as Array<{ k?: string; v?: string }> | { k?: string; v?: string }
    );
    const tags = Object.fromEntries(tagsArray.filter((t) => t.k).map((t) => [String(t.k), String(t.v || "")]));
    return isResidentialBuilding(tags);
  });
  const houses = residentialEntities.length;

  const entrancesFromNodes = nodes.filter((node) => {
    const tags = asArray((node as { tag?: unknown }).tag as Array<{ k?: string; v?: string }> | { k?: string; v?: string });
    return tags.some((tag) => tag.k === "entrance");
  }).length;

  const entrancesFromBuildings = residentialEntities.reduce((acc, entity) => {
    const tagsArray = asArray(
      (entity as { tag?: unknown }).tag as Array<{ k?: string; v?: string }> | { k?: string; v?: string }
    );
    const tags = Object.fromEntries(tagsArray.filter((t) => t.k).map((t) => [String(t.k), String(t.v || "")]));
    const entrances = parsePositiveNumber(tags.entrances);
    return acc + (entrances ?? estimateEntrancesByType(tags));
  }, 0);
  const apartmentsFromBuildings = residentialEntities.reduce((acc, entity) => {
    const tagsArray = asArray(
      (entity as { tag?: unknown }).tag as Array<{ k?: string; v?: string }> | { k?: string; v?: string }
    );
    const tags = Object.fromEntries(tagsArray.filter((t) => t.k).map((t) => [String(t.k), String(t.v || "")]));
    const entrances = parsePositiveNumber(tags.entrances) ?? estimateEntrancesByType(tags);
    return acc + estimateApartmentsByTags(tags, entrances);
  }, 0);
  const entrances = entrancesFromNodes > 0 ? entrancesFromNodes : entrancesFromBuildings;

  return {
    houses,
    entrances,
    apartments:
      apartmentsFromBuildings > 0 ? apartmentsFromBuildings : Math.max(1, Math.round(entrances * APARTMENTS_PER_ENTRANCE_ESTIMATE))
  };
}

async function fetchOsmMapApiStats(polygon: Array<{ lat: number; lng: number }>) {
  const bbox = computeBoundingBox(polygon);
  const latSpan = bbox.maxLat - bbox.minLat;
  const lngSpan = bbox.maxLng - bbox.minLng;
  if (latSpan > 0.3 || lngSpan > 0.3) {
    return null;
  }

  const padding = 0.0005;
  const url = `https://api.openstreetmap.org/api/0.6/map?bbox=${bbox.minLng - padding},${bbox.minLat - padding},${
    bbox.maxLng + padding
  },${bbox.maxLat + padding}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) {
      return null;
    }
    const xml = await response.text();
    const stats = parseOsmXmlStats(xml);
    return {
      houses: stats.houses,
      entrances: stats.entrances,
      apartments: stats.apartments,
      source: "osm_map_api"
    };
  } finally {
    clearTimeout(timeout);
  }
}

app.get("/", (_req, res) => {
  res.sendFile(path.join(publicDir, "index.html"));
});

const createShiftSchema = z.object({
  title: z.string().min(3),
  taskType: z.enum([
    "picket",
    "apm_distribution",
    "mailbox_distribution",
    "small_tasks",
    "poster_pasting",
    "contacts_collection"
  ]),
  payModel: z.enum(["per_unit", "fixed"]),
  payValue: z.number().positive(),
  maxWorkers: z.number().int().positive(),
  plannedUnits: z.number().int().nonnegative(),
  zoneLabel: z.string().optional(),
  dateISO: z.string().datetime(),
  settings: z.record(z.union([z.string(), z.number(), z.boolean()])).optional(),
  areaPolygon: z
    .array(
      z.object({
        lat: z.number(),
        lng: z.number()
      })
    )
    .min(3)
    .optional(),
  areaPolygons: z
    .array(
      z
        .array(
          z.object({
            lat: z.number(),
            lng: z.number()
          })
        )
        .min(3)
    )
    .optional(),
  points: z
    .array(
      z.object({
        address: z.string().min(3),
        lat: z.number(),
        lng: z.number(),
        plannedUnits: z.number().int().nonnegative()
      })
    )
    .min(1)
});

const createReportSchema = z.object({
  shiftId: z.string().uuid(),
  workerId: z.string().min(3),
  pointId: z.string().uuid(),
  claimedUnits: z.number().int().positive(),
  lat: z.number(),
  lng: z.number(),
  photoHashes: z.tuple([z.string().min(8), z.string().min(8)]),
  photoUrls: z.tuple([z.string().url(), z.string().url()])
});

const moderateSchema = z.object({
  status: z.enum(["approved", "rejected"]),
  approvedUnits: z.number().int().nonnegative().optional(),
  moderatorComment: z.string().max(300).optional()
});

const supportPostSchema = z.object({
  viewerUserId: z.string().min(3),
  body: z.string().min(1).max(8000),
  threadOwnerId: z.string().optional()
});

function resolveUser(userId: string): User | undefined {
  return store.users.find((user) => user.id === userId);
}

function isStaffUser(user: User | undefined): boolean {
  return Boolean(user && (user.role === "admin" || user.role === "moderator" || user.role === "operator"));
}

function findPointInShift(shiftId: string, pointId: string) {
  const shift = store.shifts.find((item) => item.id === shiftId);
  if (!shift) return null;
  const point = shift.points.find((item) => item.id === pointId);
  if (!point) return null;
  return { shift, point };
}

function updateShiftStatus(shiftId: string) {
  const shift = store.shifts.find((item) => item.id === shiftId);
  if (!shift) return;
  const relatedReports = store.reports.filter((report) => report.shiftId === shiftId);
  if (relatedReports.length === 0) {
    shift.status = "published";
    return;
  }
  const approvedUnits = relatedReports
    .filter((report) => report.status === "approved")
    .reduce((acc, report) => acc + (Number(report.approvedUnits) || 0), 0);
  if (approvedUnits >= (Number(shift.plannedUnits) || 0) && shift.plannedUnits > 0) {
    shift.status = "finished";
    return;
  }
  shift.status = "in_progress";
}

app.get("/api/support/messages", (req, res) => {
  const viewerUserId = req.query.viewerUserId;
  if (typeof viewerUserId !== "string" || viewerUserId.length < 2) {
    return res.status(400).json({ error: "Укажите viewerUserId." });
  }
  const viewer = resolveUser(viewerUserId);
  if (!viewer) {
    return res.status(403).json({ error: "Пользователь не найден." });
  }

  let items = store.supportMessages.slice();
  if (!isStaffUser(viewer)) {
    if (viewer.role !== "worker") {
      return res.status(403).json({ error: "Недостаточно прав для просмотра чата." });
    }
    items = items.filter((message) => message.threadOwnerId === viewer.id);
  }

  items.sort((a, b) => new Date(a.createdAtISO).getTime() - new Date(b.createdAtISO).getTime());
  return res.json(items);
});

app.post("/api/support/messages", (req, res) => {
  const parsed = supportPostSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }

  const viewer = resolveUser(parsed.data.viewerUserId);
  if (!viewer) {
    return res.status(403).json({ error: "Пользователь не найден." });
  }

  const body = parsed.data.body.trim();
  if (!body) {
    return res.status(400).json({ error: "Пустое сообщение." });
  }

  if (isStaffUser(viewer)) {
    const tid = parsed.data.threadOwnerId;
    if (!tid) {
      return res.status(400).json({ error: "Выберите диалог исполнителя." });
    }
    const workerUser = store.users.find((user) => user.id === tid && user.role === "worker");
    if (!workerUser) {
      return res.status(400).json({ error: "Некорректный диалог: укажите существующего исполнителя." });
    }
    const message = store.addSupportMessage({ threadOwnerId: tid, authorId: viewer.id, body });
    return res.status(201).json(message);
  }

  if (viewer.role !== "worker") {
    return res.status(403).json({ error: "Отправка недоступна для этой роли." });
  }

  const message = store.addSupportMessage({ threadOwnerId: viewer.id, authorId: viewer.id, body });
  return res.status(201).json(message);
});

app.get("/health", (_req, res) => {
  res.json({ ok: true, service: "serm-field-mvp" });
});

app.get("/api/shifts", (_req, res) => {
  res.json(store.shifts);
});

app.get("/api/users", (_req, res) => {
  res.json(store.users);
});

app.get("/api/users/rating", (_req, res) => {
  const rating = store.users
    .filter((user) => user.role === "worker")
    .map((user) => {
      const reports = store.reports.filter((report) => report.workerId === user.id);
      const approvedReports = reports.filter((report) => report.status === "approved");
      const rejectedReports = reports.filter((report) => report.status === "rejected");
      const totalApprovedUnits = approvedReports.reduce((acc, report) => acc + report.approvedUnits, 0);
      const totalClaimedUnits = reports.reduce((acc, report) => acc + report.claimedUnits, 0);
      const completedTasks = approvedReports.length;

      const earnings = approvedReports.reduce((acc, report) => {
        const shift = store.shifts.find((item) => item.id === report.shiftId);
        if (!shift) return acc;
        return shift.payModel === "fixed" ? acc + shift.payValue : acc + shift.payValue * report.approvedUnits;
      }, 0);

      const approvalRate = reports.length === 0 ? 0 : Math.round((approvedReports.length / reports.length) * 100);
      const qualityRate = totalClaimedUnits === 0 ? 0 : Math.round((totalApprovedUnits / totalClaimedUnits) * 100);
      const score = Math.round(completedTasks * 10 + approvalRate * 0.6 + qualityRate * 0.4);

      return {
        userId: user.id,
        fullName: user.fullName,
        completedTasks,
        approvedReports: approvedReports.length,
        rejectedReports: rejectedReports.length,
        approvalRate,
        totalApprovedUnits,
        earnings,
        score
      };
    })
    .sort((a, b) => b.score - a.score);

  res.json(rating);
});

app.post("/api/geo/building-stats", async (req, res) => {
  const parsed = polygonSchema.safeParse(req.body?.polygon);
  if (!parsed.success) {
    return res.status(400).json({ error: "Нужен полигон из минимум 3 точек." });
  }

  const invalidPoint = parsed.data.find((point) => !isWithinVologda(point.lat, point.lng));
  if (invalidPoint) {
    return res.status(422).json({ error: "Полигон должен быть в пределах Вологодской области." });
  }
  try {
    const stats = await fetchNashdomBuildingStats(parsed.data);
    if (!stats) {
      return res.status(422).json({
        error: "По выделенной области не удалось получить данные домов/подъездов/квартир из NashDom. Уточните контур."
      });
    }
    return res.json({
      houses: Number(stats.houses) || 0,
      entrances: Number(stats.entrances) || 0,
      apartments: Number(stats.apartments) || 0,
      source: "nashdom"
    });
  } catch (_error) {
    return res.status(502).json({
      error: "Не удалось получить данные NashDom. Попробуйте позже."
    });
  }
});

app.post("/api/geo/buildings", async (req, res) => {
  const parsed = polygonSchema.safeParse(req.body?.polygon);
  if (!parsed.success) {
    return res.status(400).json({ error: "Нужен полигон из минимум 3 точек." });
  }
  const invalidPoint = parsed.data.find((point) => !isWithinVologda(point.lat, point.lng));
  if (invalidPoint) {
    return res.status(422).json({ error: "Полигон должен быть в пределах Вологодской области." });
  }
  try {
    const featureCollection = await fetchBuildingFeaturesInPolygon(parsed.data);
    return res.json(featureCollection);
  } catch (_error) {
    return res.status(502).json({ error: "Не удалось загрузить дома по полигону." });
  }
});

app.post("/api/shifts", (req, res) => {
  const parsed = createShiftSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }

  const invalidPoint = parsed.data.points.find((point) => !isWithinVologda(point.lat, point.lng));
  if (invalidPoint) {
    return res.status(422).json({
      error: "Система ограничена Вологодской областью. Точка вне региона не допускается."
    });
  }
  const invalidPolygonPoint = parsed.data.areaPolygon?.find((point) => !isWithinVologda(point.lat, point.lng));
  if (invalidPolygonPoint) {
    return res.status(422).json({
      error: "Система ограничена Вологодской областью. Полигон зоны вне региона не допускается."
    });
  }

  if (parsed.data.areaPolygons) {
    for (const polygon of parsed.data.areaPolygons) {
      const bad = polygon.find((point) => !isWithinVologda(point.lat, point.lng));
      if (bad) {
        return res.status(422).json({
          error: "Система ограничена Вологодской областью. Один из контуров расклейки выходит за пределы региона."
        });
      }
    }
  }

  const shift = store.createShift({ ...parsed.data, zoneLabel: "Вологодская область" });
  return res.status(201).json(shift);
});

app.delete("/api/shifts", (_req, res) => {
  const deletedShifts = store.shifts.length;
  store.shifts = [];
  store.reports = [];
  store.photoHashRegistry.clear();
  store.pointLastPhotoAt.clear();
  return res.json({ ok: true, deletedShifts });
});

app.delete("/api/shifts/:shiftId", (req, res) => {
  const before = store.shifts.length;
  store.shifts = store.shifts.filter((shift) => shift.id !== req.params.shiftId);
  const deleted = before - store.shifts.length;
  if (deleted === 0) {
    return res.status(404).json({ error: "Задание не найдено." });
  }
  store.reports = store.reports.filter((report) => report.shiftId !== req.params.shiftId);
  return res.json({ ok: true, deletedShifts: deleted });
});

app.post("/api/reports", (req, res) => {
  const parsed = createReportSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }

  const shiftExists = store.shifts.some((shift) => shift.id === parsed.data.shiftId);
  if (!shiftExists) {
    return res.status(404).json({ error: "Смена не найдена." });
  }

  const target = findPointInShift(parsed.data.shiftId, parsed.data.pointId);
  if (!target) {
    return res.status(404).json({ error: "Точка не найдена в выбранной смене." });
  }
  if (!isWithinVologda(parsed.data.lat, parsed.data.lng)) {
    return res.status(422).json({
      error: "Отчет отклонен: координаты вне Вологодской области."
    });
  }

  try {
    const report = store.createReport(parsed.data);
    updateShiftStatus(report.shiftId);
    return res.status(201).json(report);
  } catch (error) {
    return res.status(422).json({
      error: error instanceof Error ? error.message : "Не удалось отправить отчёт."
    });
  }
});

app.get("/api/reports", (req, res) => {
  const status = req.query.status;
  const items =
    typeof status === "string" ? store.reports.filter((report) => report.status === status) : store.reports;
  res.json(items);
});

app.patch("/api/reports/:reportId/moderate", (req, res) => {
  const parsed = moderateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }

  const report = store.reports.find((item) => item.id === req.params.reportId);
  if (!report) {
    return res.status(404).json({ error: "Отчет не найден." });
  }

  report.status = parsed.data.status;
  report.approvedUnits = parsed.data.status === "approved" ? parsed.data.approvedUnits ?? report.claimedUnits : 0;
  report.moderatorComment = parsed.data.moderatorComment;
  updateShiftStatus(report.shiftId);
  return res.json(report);
});

const mobileClaimSchema = z.object({
  workerId: z.string().min(3)
});

const mobileSessionStartSchema = z.object({
  workerId: z.string().min(3)
});

const mobileGeoSchema = z.object({
  workerId: z.string().min(3),
  lat: z.number(),
  lng: z.number()
});

const mobileReportSchema = z.object({
  shiftId: z.string().uuid(),
  workerId: z.string().min(3),
  pointId: z.string().uuid(),
  claimedUnits: z.number().int().positive(),
  lat: z.number(),
  lng: z.number(),
  capturedAtISO: z.string().datetime(),
  cameraOnly: z.literal(true),
  photoHashes: z.tuple([z.string().min(8), z.string().min(8)]),
  photoDataUrls: z.tuple([z.string().min(32), z.string().min(32)])
});

function startOfDayISO(date: Date): string {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
}

function endOfDayISO(date: Date): string {
  const d = new Date(date);
  d.setHours(23, 59, 59, 999);
  return d.toISOString();
}

app.get("/api/mobile/shifts", (req, res) => {
  const workerId = req.query.workerId;
  const dateRaw = req.query.date;
  if (typeof workerId !== "string" || workerId.length < 2) {
    return res.status(400).json({ error: "Укажите workerId." });
  }
  const worker = resolveUser(workerId);
  if (!worker || worker.role !== "worker") {
    return res.status(403).json({ error: "Исполнитель не найден." });
  }

  const day = typeof dateRaw === "string" && dateRaw.length >= 8 ? new Date(dateRaw) : new Date();
  if (Number.isNaN(day.getTime())) {
    return res.status(400).json({ error: "Некорректная дата." });
  }
  const from = startOfDayISO(day);
  const to = endOfDayISO(day);

  const items = store.shifts
    .filter((shift) => {
      const t = new Date(shift.dateISO).getTime();
      return t >= new Date(from).getTime() && t <= new Date(to).getTime();
    })
    .filter((shift) => shift.status === "published" || shift.status === "in_progress")
    .map((shift) => {
      const claim = store.shiftClaims.find(
        (item) => item.shiftId === shift.id && item.workerId === workerId && item.status === "active"
      );
      const workersTaken = store.shiftClaims.filter(
        (item) => item.shiftId === shift.id && item.status === "active"
      ).length;
      return {
        ...shift,
        claimedByMe: Boolean(claim),
        claimId: claim?.id,
        slotsLeft: Math.max(0, shift.maxWorkers - workersTaken)
      };
    });

  return res.json(items);
});

app.post("/api/mobile/shifts/:shiftId/claim", (req, res) => {
  const parsed = mobileClaimSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  try {
    const claim = store.claimShift(req.params.shiftId, parsed.data.workerId);
    return res.status(201).json(claim);
  } catch (error) {
    return res.status(422).json({
      error: error instanceof Error ? error.message : "Не удалось взять задание."
    });
  }
});

app.post("/api/mobile/shifts/:shiftId/sessions/start", (req, res) => {
  const parsed = mobileSessionStartSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  try {
    const session = store.startShiftSession(req.params.shiftId, parsed.data.workerId);
    return res.status(201).json(session);
  } catch (error) {
    return res.status(422).json({
      error: error instanceof Error ? error.message : "Не удалось начать смену."
    });
  }
});

app.post("/api/mobile/sessions/:sessionId/geo", (req, res) => {
  const parsed = mobileGeoSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  if (!isWithinVologda(parsed.data.lat, parsed.data.lng)) {
    return res.status(422).json({ error: "Координаты вне Вологодской области." });
  }
  try {
    const ping = store.recordGeoPing(req.params.sessionId, parsed.data.workerId, parsed.data.lat, parsed.data.lng);
    return res.status(201).json(ping);
  } catch (error) {
    return res.status(422).json({
      error: error instanceof Error ? error.message : "Не удалось записать геопозицию."
    });
  }
});

app.get("/api/mobile/sessions/:sessionId/geo", (req, res) => {
  const workerId = req.query.workerId;
  if (typeof workerId !== "string") {
    return res.status(400).json({ error: "Укажите workerId." });
  }
  const items = store.geoPings
    .filter((ping) => ping.sessionId === req.params.sessionId && ping.workerId === workerId)
    .sort((a, b) => new Date(a.recordedAtISO).getTime() - new Date(b.recordedAtISO).getTime());
  return res.json(items);
});

app.post("/api/mobile/sessions/:sessionId/stop", (req, res) => {
  const parsed = mobileSessionStartSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  try {
    const session = store.endShiftSession(req.params.sessionId, parsed.data.workerId);
    return res.json(session);
  } catch (error) {
    return res.status(422).json({
      error: error instanceof Error ? error.message : "Не удалось завершить смену."
    });
  }
});

app.get("/api/mobile/workers/:workerId/profile", (req, res) => {
  const profile = store.getWorkerProfile(req.params.workerId);
  if (!profile) {
    return res.status(404).json({ error: "Исполнитель не найден." });
  }
  return res.json(profile);
});

app.post("/api/mobile/reports", (req, res) => {
  const parsed = mobileReportSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  if (!isWithinVologda(parsed.data.lat, parsed.data.lng)) {
    return res.status(422).json({ error: "Отчет отклонен: координаты вне Вологодской области." });
  }
  const target = findPointInShift(parsed.data.shiftId, parsed.data.pointId);
  if (!target) {
    return res.status(404).json({ error: "Точка не найдена в выбранной смене." });
  }
  try {
    const report = store.createMobileReport(parsed.data);
    updateShiftStatus(report.shiftId);
    return res.status(201).json(report);
  } catch (error) {
    return res.status(422).json({
      error: error instanceof Error ? error.message : "Не удалось отправить отчёт."
    });
  }
});

app.get("/api/dashboard", (_req, res) => {
  const pending = store.reports.filter((report) => report.status === "pending").length;
  const approved = store.reports.filter((report) => report.status === "approved").length;
  const rejected = store.reports.filter((report) => report.status === "rejected").length;

  const totalApprovedUnits = store.reports.reduce((acc, report) => acc + report.approvedUnits, 0);
  const totalPayout = store.reports.reduce((acc, report) => {
    const shift = store.shifts.find((item) => item.id === report.shiftId);
    if (!shift || report.status !== "approved") {
      return acc;
    }
    if (shift.payModel === "fixed") {
      return acc + shift.payValue;
    }
    return acc + shift.payValue * report.approvedUnits;
  }, 0);

  res.json({
    shiftsToday: store.shifts.length,
    reportsPending: pending,
    reportsApproved: approved,
    reportsRejected: rejected,
    totalApprovedUnits,
    totalPayout
  });
});

app.get("/api/export.csv", (_req, res) => {
  const rows = [
    [
      "report_id",
      "worker_id",
      "shift_id",
      "point_id",
      "claimed_units",
      "approved_units",
      "status",
      "moderator_comment",
      "created_at"
    ].join(",")
  ];

  for (const report of store.reports) {
    rows.push(
      [
        report.id,
        report.workerId,
        report.shiftId,
        report.pointId,
        String(report.claimedUnits),
        String(report.approvedUnits),
        report.status,
        JSON.stringify(report.moderatorComment ?? ""),
        report.createdAtISO
      ].join(",")
    );
  }

  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", "attachment; filename=reports.csv");
  res.send(rows.join("\n"));
});

const PORT = process.env.PORT ? Number(process.env.PORT) : 4000;
app.listen(PORT, () => {
  console.log(`API running on http://localhost:${PORT}`);
});
