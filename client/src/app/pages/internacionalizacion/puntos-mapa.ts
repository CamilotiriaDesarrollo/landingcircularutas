import type { EventoInternacional } from '@/data/eventosInternacionales'

type Coordinate = [longitude: number, latitude: number]
type Ring = Coordinate[]
type Polygon = Ring[]
type MultiPolygon = Polygon[]

export type CountryOutlines = Record<string, MultiPolygon>
export type EventPositions = Map<string, [latitude: number, longitude: number]>

function hasCoordinates(event: EventoInternacional): event is EventoInternacional & { lat: number; lng: number } {
  return typeof event.lat === 'number' && Number.isFinite(event.lat)
    && typeof event.lng === 'number' && Number.isFinite(event.lng)
}

function insideRing(point: Coordinate, ring: Ring): boolean {
  let inside = false
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index++) {
    const a = ring[index]
    const b = ring[previous]
    if ((a[1] > point[1]) !== (b[1] > point[1])
      && point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0]) {
      inside = !inside
    }
  }
  return inside
}

function insidePolygon(point: Coordinate, polygon: Polygon): boolean {
  return polygon.length > 0
    && insideRing(point, polygon[0])
    && !polygon.slice(1).some(hole => insideRing(point, hole))
}

function bounds(polygons: MultiPolygon): [number, number, number, number] {
  let west = Infinity
  let south = Infinity
  let east = -Infinity
  let north = -Infinity
  for (const polygon of polygons) {
    for (const [longitude, latitude] of polygon[0] ?? []) {
      west = Math.min(west, longitude)
      south = Math.min(south, latitude)
      east = Math.max(east, longitude)
      north = Math.max(north, latitude)
    }
  }
  return [west, south, east, north]
}

function hash(text: string): number {
  let value = 2166136261
  for (const character of text) {
    value = Math.imul(value ^ character.charCodeAt(0), 16777619)
  }
  return value >>> 0
}

function random(seed: number): () => number {
  let state = seed
  return () => {
    state += 0x6d2b79f5
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

function spreadPoint(
  event: EventoInternacional & { lat: number; lng: number },
  polygons: MultiPolygon,
  occupied: Coordinate[],
  groupSize: number,
): Coordinate {
  const next = random(hash(event.id))
  const [west, south, east, north] = bounds(polygons)
  if (!Number.isFinite(west) || west === east || south === north) {
    return [event.lng, event.lat]
  }

  // Accept the first point with enough room. Keep the best candidate as a
  // fallback for small or crowded countries.
  let best: Coordinate = [event.lng, event.lat]
  let bestDistance = -1
  const longitudeScale = Math.max(0.2, Math.cos((event.lat * Math.PI) / 180))
  const shorterSide = Math.min((east - west) * longitudeScale, north - south)
  const minGap = shorterSide / (Math.sqrt(groupSize) + 1)
  for (let attempt = 0; attempt < 500; attempt++) {
    const candidate: Coordinate = [west + next() * (east - west), south + next() * (north - south)]
    if (!polygons.some(polygon => insidePolygon(candidate, polygon))) continue
    const distance = Math.min(...occupied.map(([lng, lat]) => {
      const dx = (candidate[0] - lng) * longitudeScale
      const dy = candidate[1] - lat
      return dx * dx + dy * dy
    }))
    if (distance > bestDistance) {
      best = candidate
      bestDistance = distance
    }
    if (distance >= minGap * minGap) return candidate
  }
  return best
}

/** Stable positions inside each country; pins indicate events, not venues. */
export function distributeEventPositions(
  events: readonly EventoInternacional[],
  outlines: CountryOutlines,
): EventPositions {
  const positions: EventPositions = new Map()
  const groups = new Map<string, (EventoInternacional & { lat: number; lng: number })[]>()

  for (const event of events) {
    if (!hasCoordinates(event)) continue
    positions.set(event.id, [event.lat, event.lng])
    const group = groups.get(event.pais) ?? []
    group.push(event)
    groups.set(event.pais, group)
  }

  for (const [countryName, group] of groups) {
    if (group.length < 2) continue
    const country = outlines[countryName]
    if (!country?.length) continue
    // Keep island and overseas groups on the landmass containing most source
    // locations. UK events can occupy all four constituent map units.
    const polygons = countryName === 'Reino Unido' ? country : [
      [...country].sort((a, b) => {
        const count = (polygon: Polygon) => group.filter(event =>
          insidePolygon([event.lng, event.lat], polygon)).length
        return count(b) - count(a)
      })[0],
    ]
    const countryPoints: Coordinate[] = []
    for (const event of [...group].sort((a, b) => a.id.localeCompare(b.id))) {
      const point = spreadPoint(event, polygons, countryPoints, group.length)
      positions.set(event.id, [point[1], point[0]])
      countryPoints.push(point)
    }
  }
  return positions
}
