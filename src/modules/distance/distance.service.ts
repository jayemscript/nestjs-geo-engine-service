import { BadRequestException, Injectable } from '@nestjs/common';
import {
  bearing,
  degreesToRadians,
  distance,
  lengthToRadians,
  radiansToDegrees,
  radiansToLength,
} from '@turf/turf';
import type {
  BatchDistanceDto,
  CalculateDistanceDto,
  CoordinatePairDto,
  DistanceCoordinateDto,
  DistanceDestinationDto,
  DistanceUnit,
  NearestDistanceDto,
  WithinRadiusDto,
} from './distance.dto';

@Injectable()
export class DistanceService {
  calculate({ from, to, units }: CalculateDistanceDto) {
    return { distance: this.measure(from, to, units), units };
  }

  batch({ pairs, units }: BatchDistanceDto) {
    const distances = pairs.map(({ from, to }) => this.measure(from, to, units));
    return { distances, units };
  }

  nearest({ origin, candidates, limit, units }: NearestDistanceDto) {
    const results = this.measureCandidates(origin, candidates, units)
      .sort((a, b) => a.distance - b.distance || a.index - b.index)
      .slice(0, limit);
    return { results, units };
  }

  withinRadius({ origin, candidates, radius, units }: WithinRadiusDto) {
    const results = this.measureCandidates(origin, candidates, units)
      .filter((candidate) => candidate.distance <= radius);
    return { results, units };
  }

  bearing({ from, to }: CoordinatePairDto) {
    if (this.isSamePoint(from, to)) {
      throw new BadRequestException({
        code: 'DISTANCE_BEARING_UNDEFINED',
        message: 'Bearing requires two distinct coordinates.',
      });
    }
    this.requireUniquePath(from, to);
    return { bearing: bearing(this.position(from), this.position(to)) };
  }

  destination({
    origin,
    distance: length,
    bearing: heading,
    units,
  }: DistanceDestinationDto) {
    return { coordinate: this.project(origin, length, heading, units) };
  }

  midpoint({ from, to }: CoordinatePairDto) {
    this.requireUniquePath(from, to);
    const length = this.measure(from, to, 'kilometers');
    const heading = bearing(this.position(from), this.position(to));
    return { coordinate: this.project(from, length / 2, heading, 'kilometers') };
  }

  private measureCandidates(
    origin: DistanceCoordinateDto,
    candidates: DistanceCoordinateDto[],
    units: DistanceUnit,
  ) {
    return candidates.map((coordinate, index) => ({
      index,
      coordinate,
      distance: this.measure(origin, coordinate, units),
    }));
  }

  private measure(
    from: DistanceCoordinateDto,
    to: DistanceCoordinateDto,
    units: DistanceUnit,
  ): number {
    if (this.isSamePoint(from, to)) return 0;

    const length = distance(this.position(from), this.position(to), { units });
    // Turf's Haversine term can round slightly above 1 near antipodes.
    return Number.isNaN(length) ? radiansToLength(Math.PI, units) : length;
  }

  private project(
    origin: DistanceCoordinateDto,
    length: number,
    heading: number,
    units: DistanceUnit,
  ): DistanceCoordinateDto {
    if (length === 0) return origin;

    const angle = lengthToRadians(length, units);
    const latitude = degreesToRadians(origin.lat);
    const azimuth = degreesToRadians(heading);
    const north = Math.sin(angle) * Math.cos(azimuth);
    const east = Math.sin(angle) * Math.sin(azimuth);
    const radial = Math.cos(latitude) * Math.cos(angle) - Math.sin(latitude) * north;
    const vertical = Math.sin(latitude) * Math.cos(angle) + Math.cos(latitude) * north;

    // atan2 stays defined when a projection lands at a pole.
    const lat = radiansToDegrees(Math.atan2(vertical, Math.hypot(radial, east)));
    const lon = origin.lon + radiansToDegrees(Math.atan2(east, radial));
    const longitude = lon > 180 ? lon - 360 : lon < -180 ? lon + 360 : lon;
    return { lat, lon: longitude };
  }

  private position({ lat, lon }: DistanceCoordinateDto): [number, number] {
    return [lon, lat];
  }

  private isSamePoint(from: DistanceCoordinateDto, to: DistanceCoordinateDto): boolean {
    const longitudeDifference = Math.abs(from.lon - to.lon);
    return (
      from.lat === to.lat &&
      (longitudeDifference === 0 || longitudeDifference === 360 || Math.abs(from.lat) === 90)
    );
  }

  private requireUniquePath(from: DistanceCoordinateDto, to: DistanceCoordinateDto): void {
    if (from.lat === -to.lat && (Math.abs(from.lon - to.lon) === 180 || Math.abs(from.lat) === 90)) {
      throw new BadRequestException({
        code: 'DISTANCE_ANTIPODAL_POINTS',
        message: 'Opposite points on the globe have no unique shortest path.',
      });
    }
  }
}
