import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsNumber,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class MatrixCoordinateDto {
  @ApiProperty({ minimum: -90, maximum: 90, example: 14.536 })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-90)
  @Max(90)
  latitude!: number;

  @ApiProperty({ minimum: -180, maximum: 180, example: 121.024 })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-180)
  @Max(180)
  longitude!: number;
}

export class CalculateRouteMatrixDto {
  @ApiProperty({
    type: () => MatrixCoordinateDto,
    isArray: true,
    minItems: 1,
    maxItems: 25,
    description: 'Ordered source coordinates. Their indexes identify matrix rows. The service accepts at most 25 coordinates on each axis.',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => MatrixCoordinateDto)
  sources!: MatrixCoordinateDto[];

  @ApiProperty({
    type: () => MatrixCoordinateDto,
    isArray: true,
    minItems: 1,
    maxItems: 25,
    description: 'Ordered target coordinates. Their indexes identify matrix columns. The service accepts at most 25 coordinates on each axis.',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => MatrixCoordinateDto)
  targets!: MatrixCoordinateDto[];

  @ApiProperty({ enum: ['drive', 'walk', 'bicycle'], example: 'drive' })
  @IsIn(['drive', 'walk', 'bicycle'])
  mode!: 'drive' | 'walk' | 'bicycle';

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

  @ApiPropertyOptional({ enum: ['default', 'no-store'], default: 'default' })
  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(['default', 'no-store'])
  cacheMode?: 'default' | 'no-store';
}
