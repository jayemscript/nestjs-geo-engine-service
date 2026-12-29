import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

const RFC3339_WHOLE_SECOND =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/;

export class PlannerCoordinateDto {
  @ApiProperty({ minimum: -90, maximum: 90 })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-90)
  @Max(90)
  latitude!: number;

  @ApiProperty({ minimum: -180, maximum: 180 })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-180)
  @Max(180)
  longitude!: number;
}

export class PlannerWindowDto {
  @ApiProperty({ example: '2027-01-01T09:00:00Z' })
  @IsString()
  @Matches(RFC3339_WHOLE_SECOND)
  startAt!: string;

  @ApiProperty({ example: '2027-01-01T10:00:00Z' })
  @IsString()
  @Matches(RFC3339_WHOLE_SECOND)
  endAt!: string;
}

export class PlannerPointDto {
  @ApiProperty({ type: () => PlannerCoordinateDto })
  @ValidateNested()
  @Type(() => PlannerCoordinateDto)
  location!: PlannerCoordinateDto;

  @ApiPropertyOptional({ minimum: 0, maximum: 86_400, default: 0 })
  @ValidateIf((_object, value) => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(86_400)
  serviceSeconds?: number;

  @ApiPropertyOptional({
    type: () => PlannerWindowDto,
    isArray: true,
    maxItems: 8,
    description: 'Arrival windows. Each end is inclusive.',
  })
  @ValidateIf((_object, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(8)
  @ValidateNested({ each: true })
  @Type(() => PlannerWindowDto)
  timeWindows?: PlannerWindowDto[];
}

export class PlannerAgentDto {
  @ApiProperty({ minLength: 1, maxLength: 128 })
  @IsString()
  @Length(1, 128)
  id!: string;

  @ApiProperty({ type: () => PlannerCoordinateDto })
  @ValidateNested()
  @Type(() => PlannerCoordinateDto)
  start!: PlannerCoordinateDto;

  @ApiPropertyOptional({ type: () => PlannerCoordinateDto })
  @ValidateIf((_object, value) => value !== undefined)
  @ValidateNested()
  @Type(() => PlannerCoordinateDto)
  end?: PlannerCoordinateDto;

  @ApiPropertyOptional({
    type: () => PlannerWindowDto,
    isArray: true,
    maxItems: 8,
    description: 'Disjoint availability periods within the plan horizon. Defaults to the full horizon.',
  })
  @ValidateIf((_object, value) => value !== undefined)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(8)
  @ValidateNested({ each: true })
  @Type(() => PlannerWindowDto)
  availabilityWindows?: PlannerWindowDto[];

  @ApiPropertyOptional({ type: String, isArray: true, maxItems: 20 })
  @ValidateIf((_object, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(20)
  @ArrayUnique()
  @IsString({ each: true })
  @Length(1, 80, { each: true })
  skills?: string[];
}

export class PlannerJobDto {
  @ApiProperty({ minLength: 1, maxLength: 128 })
  @IsString()
  @Length(1, 128)
  id!: string;

  @ApiProperty({ type: () => PlannerPointDto })
  @ValidateNested()
  @Type(() => PlannerPointDto)
  point!: PlannerPointDto;

  @ApiPropertyOptional({ type: String, isArray: true, maxItems: 20 })
  @ValidateIf((_object, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(20)
  @ArrayUnique()
  @IsString({ each: true })
  @Length(1, 80, { each: true })
  requirements?: string[];

  @ApiPropertyOptional({ minimum: 0, maximum: 100, default: 0 })
  @ValidateIf((_object, value) => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(100)
  priority?: number;
}

export class PlannerShipmentDto {
  @ApiProperty({ minLength: 1, maxLength: 128 })
  @IsString()
  @Length(1, 128)
  id!: string;

  @ApiProperty({ type: () => PlannerPointDto })
  @ValidateNested()
  @Type(() => PlannerPointDto)
  pickup!: PlannerPointDto;

  @ApiProperty({ type: () => PlannerPointDto })
  @ValidateNested()
  @Type(() => PlannerPointDto)
  dropoff!: PlannerPointDto;

  @ApiPropertyOptional({ type: String, isArray: true, maxItems: 20 })
  @ValidateIf((_object, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(20)
  @ArrayUnique()
  @IsString({ each: true })
  @Length(1, 80, { each: true })
  requirements?: string[];

  @ApiPropertyOptional({ minimum: 0, maximum: 100, default: 0 })
  @ValidateIf((_object, value) => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(100)
  priority?: number;
}

export class OptimizeRoutePlanDto {
  @ApiProperty({ example: '2027-01-01T09:00:00Z' })
  @IsString()
  @Matches(RFC3339_WHOLE_SECOND)
  planStartAt!: string;

  @ApiProperty({ example: '2027-01-01T17:00:00Z' })
  @IsString()
  @Matches(RFC3339_WHOLE_SECOND)
  planEndAt!: string;

  @ApiProperty({ enum: ['drive'], default: 'drive' })
  @IsIn(['drive'])
  mode!: 'drive';

  @ApiPropertyOptional({ enum: ['freeFlow', 'approximated'], default: 'freeFlow' })
  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(['freeFlow', 'approximated'])
  trafficModel?: 'freeFlow' | 'approximated';

  @ApiPropertyOptional({ enum: ['tolls', 'highways', 'ferries'], isArray: true })
  @ValidateIf((_object, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(3)
  @ArrayUnique()
  @IsIn(['tolls', 'highways', 'ferries'], { each: true })
  avoid?: Array<'tolls' | 'highways' | 'ferries'>;

  @ApiProperty({ type: () => PlannerAgentDto, isArray: true, minItems: 1, maxItems: 10 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => PlannerAgentDto)
  agents!: PlannerAgentDto[];

  @ApiPropertyOptional({ type: () => PlannerJobDto, isArray: true, maxItems: 40 })
  @ValidateIf((_object, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(40)
  @ValidateNested({ each: true })
  @Type(() => PlannerJobDto)
  jobs?: PlannerJobDto[];

  @ApiPropertyOptional({ type: () => PlannerShipmentDto, isArray: true, maxItems: 40 })
  @ValidateIf((_object, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(40)
  @ValidateNested({ each: true })
  @Type(() => PlannerShipmentDto)
  shipments?: PlannerShipmentDto[];

  @ApiPropertyOptional({ enum: ['default', 'no-store'], default: 'default' })
  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(['default', 'no-store'])
  cacheMode?: 'default' | 'no-store';
}
