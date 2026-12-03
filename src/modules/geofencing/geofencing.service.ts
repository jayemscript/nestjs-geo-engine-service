import { Injectable } from '@nestjs/common';
import { bboxPolygon, booleanPointInPolygon, point } from '@turf/turf';
import type { GeofencingCheckDto, GeofencingGeometryDto, GeofencingMatchDto } from './geofencing.dto';

@Injectable()
export class GeofencingService {
  check({ point: location, geometry }: GeofencingCheckDto) {
    return { inside: this.contains(location, geometry) };
  }

  match({ point: location, zones }: GeofencingMatchDto) {
    return { matchedZoneIds: zones.filter((zone) => this.contains(location, zone.geometry)).map((zone) => zone.id) };
  }

  private contains(location: { lat: number; lon: number }, geometry: GeofencingGeometryDto): boolean {
    const target = point([location.lon, location.lat]);
    const fence = geometry.type === 'bbox'
      ? bboxPolygon(geometry.bbox as [number, number, number, number])
      : { type: 'Feature' as const, properties: {}, geometry: geometry as never };
    return booleanPointInPolygon(target, fence);
  }
}
