import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  Allow,
  IsArray,
  IsNumber,
  IsObject,
  IsString,
  Max,
  Min,
  Validate,
  ValidateNested,
  ValidatorConstraint,
  type ValidationArguments,
  type ValidatorConstraintInterface,
} from 'class-validator';
import { booleanValid, feature, multiPolygon, point, polygon } from '@turf/turf';

const MAX_ZONES = 25;
const MAX_POSITIONS = 2_000;

export class GeofencingPointDto {
  @ApiProperty({ minimum: -90, maximum: 90, example: 14.5995 })
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat!: number;

  @ApiProperty({ minimum: -180, maximum: 180, example: 120.9842 })
  @IsNumber()
  @Min(-180)
  @Max(180)
  lon!: number;
}

function isPosition(value: unknown): value is [number, number] {
  return Array.isArray(value) && value.length >= 2 &&
    Number.isFinite(value[0]) && Number.isFinite(value[1]) &&
    value[0] >= -180 && value[0] <= 180 && value[1] >= -90 && value[1] <= 90;
}

function countPositions(value: unknown): number {
  if (isPosition(value)) return 1;
  if (!Array.isArray(value)) return 0;
  return value.reduce<number>((count, item) => count + countPositions(item), 0);
}

@ValidatorConstraint({ name: 'isFenceGeometry', async: false })
class FenceGeometryConstraint implements ValidatorConstraintInterface {
  validate(_value: unknown, args: ValidationArguments): boolean {
    try {
      const geometry = args.object as { type?: unknown; bbox?: unknown; coordinates?: unknown };
      if (!geometry || typeof geometry !== 'object' || Array.isArray(geometry)) return false;
      if (geometry.type === 'bbox') {
        if (!Array.isArray(geometry.bbox) || geometry.bbox.length !== 4 ||
          !geometry.bbox.every(Number.isFinite)) return false;
        const [west, south, east, north] = geometry.bbox as number[];
        return west >= -180 && east <= 180 && south >= -90 && north <= 90 &&
          west < east && south < north;
      }
      if ((geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon') ||
        countPositions(geometry.coordinates) > MAX_POSITIONS) return false;

      const turfGeometry = geometry.type === 'Polygon'
        ? polygon(geometry.coordinates as number[][][]).geometry
        : multiPolygon(geometry.coordinates as number[][][][]).geometry;
      return booleanValid(feature(turfGeometry));
    } catch {
      return false;
    }
  }

  defaultMessage(): string {
    return `geometry must be a valid bbox, Polygon, or MultiPolygon with no more than ${MAX_POSITIONS} positions.`;
  }
}

export class GeofencingGeometryDto {
  @ApiProperty({ enum: ['bbox', 'Polygon', 'MultiPolygon'], example: 'bbox' })
  @Allow()
  @Validate(FenceGeometryConstraint)
  type!: string;

  @ApiPropertyOptional({ type: [Number], minItems: 4, maxItems: 4, example: [120.9, 14.5, 121, 14.7] })
  @Allow()
  bbox?: unknown;

  @ApiPropertyOptional({ type: 'array', example: [[[120.9, 14.5], [121, 14.5], [121, 14.7], [120.9, 14.7], [120.9, 14.5]]] })
  @Allow()
  coordinates?: unknown;
}

@ValidatorConstraint({ name: 'uniqueZoneIds', async: false })
class UniqueZoneIdsConstraint implements ValidatorConstraintInterface {
  validate(zones: unknown): boolean {
    if (!Array.isArray(zones)) return false;
    const ids = zones.map((zone) => zone && typeof zone === 'object' ? (zone as { id?: unknown }).id : undefined);
    return ids.every((id) => typeof id === 'string') && new Set(ids).size === ids.length;
  }

  defaultMessage(): string {
    return 'zones must contain unique string IDs.';
  }
}

export class GeofencingCheckDto {
  @ApiProperty({ type: GeofencingPointDto })
  @IsObject()
  @ValidateNested()
  @Type(() => GeofencingPointDto)
  point!: GeofencingPointDto;

  @ApiProperty({ type: GeofencingGeometryDto })
  @IsObject()
  @ValidateNested()
  @Type(() => GeofencingGeometryDto)
  geometry!: GeofencingGeometryDto;
}

export class GeofencingZoneDto {
  @ApiProperty({ example: 'warehouse-east' })
  @IsString()
  id!: string;

  @ApiProperty({ type: GeofencingGeometryDto })
  @IsObject()
  @ValidateNested()
  @Type(() => GeofencingGeometryDto)
  geometry!: GeofencingGeometryDto;
}

export class GeofencingMatchDto {
  @ApiProperty({ type: GeofencingPointDto })
  @IsObject()
  @ValidateNested()
  @Type(() => GeofencingPointDto)
  point!: GeofencingPointDto;

  @ApiProperty({ type: [GeofencingZoneDto], maxItems: MAX_ZONES })
  @IsArray()
  @ArrayMaxSize(MAX_ZONES)
  @Validate(UniqueZoneIdsConstraint)
  @ValidateNested({ each: true })
  @Type(() => GeofencingZoneDto)
  zones!: GeofencingZoneDto[];
}
