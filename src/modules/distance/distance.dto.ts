import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

const DISTANCE_UNITS = ['kilometers', 'meters', 'miles'] as const;
const MAX_BATCH_PAIRS = 100;
const MAX_CANDIDATES = 500;

export type DistanceUnit = (typeof DISTANCE_UNITS)[number];

export class DistanceCoordinateDto {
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

export class CoordinatePairDto {
  @ApiProperty({ type: DistanceCoordinateDto })
  @IsObject()
  @ValidateNested()
  @Type(() => DistanceCoordinateDto)
  from!: DistanceCoordinateDto;

  @ApiProperty({ type: DistanceCoordinateDto })
  @IsObject()
  @ValidateNested()
  @Type(() => DistanceCoordinateDto)
  to!: DistanceCoordinateDto;
}

class DistanceUnitsDto {
  @ApiPropertyOptional({ enum: [...DISTANCE_UNITS], default: 'kilometers' })
  @IsIn(DISTANCE_UNITS)
  units: DistanceUnit = 'kilometers';
}

export class CalculateDistanceDto extends CoordinatePairDto {
  @ApiPropertyOptional({ enum: [...DISTANCE_UNITS], default: 'kilometers' })
  @IsIn(DISTANCE_UNITS)
  units: DistanceUnit = 'kilometers';
}

export class BatchDistanceDto extends DistanceUnitsDto {
  @ApiProperty({ type: [CoordinatePairDto], maxItems: MAX_BATCH_PAIRS })
  @IsArray()
  @ArrayMaxSize(MAX_BATCH_PAIRS)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => CoordinatePairDto)
  pairs!: CoordinatePairDto[];
}

class DistanceOriginDto extends DistanceUnitsDto {
  @ApiProperty({ type: DistanceCoordinateDto })
  @IsObject()
  @ValidateNested()
  @Type(() => DistanceCoordinateDto)
  origin!: DistanceCoordinateDto;
}

class DistanceCandidatesDto extends DistanceOriginDto {
  @ApiProperty({ type: [DistanceCoordinateDto], maxItems: MAX_CANDIDATES })
  @IsArray()
  @ArrayMaxSize(MAX_CANDIDATES)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => DistanceCoordinateDto)
  candidates!: DistanceCoordinateDto[];
}

export class NearestDistanceDto extends DistanceCandidatesDto {
  @ApiPropertyOptional({ minimum: 1, maximum: MAX_CANDIDATES, default: 1 })
  @IsInt()
  @Min(1)
  @Max(MAX_CANDIDATES)
  limit: number = 1;
}

export class WithinRadiusDto extends DistanceCandidatesDto {
  @ApiProperty({ minimum: 0, example: 5 })
  @IsNumber()
  @Min(0)
  radius!: number;
}

export class DistanceDestinationDto extends DistanceOriginDto {
  @ApiProperty({ minimum: 0, example: 5 })
  @IsNumber()
  @Min(0)
  distance!: number;

  @ApiProperty({ minimum: -180, maximum: 180, example: 90 })
  @IsNumber()
  @Min(-180)
  @Max(180)
  bearing!: number;
}
