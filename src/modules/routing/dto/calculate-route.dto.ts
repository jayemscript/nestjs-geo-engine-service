import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsNumber,
  Max,
  Min,
  Validate,
  ValidateIf,
  ValidateNested,
  ValidatorConstraint,
  ValidatorConstraintInterface,
  type ValidationArguments,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { RoutingMode } from '../routing.types';

export const SUPPORTED_ROUTE_LANGUAGES = [
  'bg', 'ca', 'cs', 'da', 'de', 'el', 'en-GB', 'en', 'es', 'et', 'fi', 'fr',
  'hi', 'hu', 'it', 'ja', 'nb-NO', 'nl', 'pl', 'pt-BR', 'pt', 'ro', 'ru',
  'sk', 'sl', 'sv', 'tr', 'uk',
] as const;

@ValidatorConstraint({ name: 'routeLanguageRequiresSteps', async: false })
export class RouteLanguageRequiresStepsConstraint implements ValidatorConstraintInterface {
  validate(value: unknown, args?: ValidationArguments): boolean {
    if (!args) return false;
    const includeSteps = (args.object as { includeSteps?: boolean }).includeSteps;
    if (includeSteps !== true) return value === undefined;
    if (value === undefined) return true;
    return typeof value === 'string' &&
      (SUPPORTED_ROUTE_LANGUAGES as readonly string[]).includes(value);
  }

  defaultMessage(): string {
    return 'language must be supported and includeSteps must be true.';
  }
}

export class RoutingCoordinateDto {
  @ApiProperty({ minimum: -90, maximum: 90, example: 14.536 })
  @Min(-90)
  @Max(90)
  @IsNumber({ allowNaN: false, allowInfinity: false })
  latitude!: number;

  @ApiProperty({ minimum: -180, maximum: 180, example: 121.024 })
  @Min(-180)
  @Max(180)
  @IsNumber({ allowNaN: false, allowInfinity: false })
  longitude!: number;
}

export class CalculateRouteDto {
  @ApiProperty({
    type: () => RoutingCoordinateDto,
    isArray: true,
    minItems: 2,
    maxItems: 25,
    description: 'Coordinates in travel order. Interior points are stopovers.',
  })
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(25)
  @ValidateNested({ each: true })
  @Type(() => RoutingCoordinateDto)
  waypoints!: RoutingCoordinateDto[];

  @ApiProperty({ enum: ['drive', 'walk', 'bicycle'], example: 'drive' })
  @IsIn(['drive', 'walk', 'bicycle'] satisfies RoutingMode[])
  mode!: RoutingMode;

  @ApiPropertyOptional({ enum: ['freeFlow', 'approximated'], default: 'freeFlow' })
  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(['freeFlow', 'approximated'])
  trafficModel?: 'freeFlow' | 'approximated';

  @ApiPropertyOptional({ enum: ['tolls', 'highways', 'ferries'], isArray: true })
  @ValidateIf((_object, value) => value !== undefined)
  @IsArray()
  @ArrayUnique()
  @IsIn(['tolls', 'highways', 'ferries'], { each: true })
  avoid?: Array<'tolls' | 'highways' | 'ferries'>;

  @ApiPropertyOptional({ default: false })
  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  includeSteps?: boolean;

  @ApiPropertyOptional({
    enum: SUPPORTED_ROUTE_LANGUAGES,
    description: 'Accepted only when includeSteps is true.',
    example: 'en',
  })
  @ValidateIf((_object, value) => value !== undefined)
  @Validate(RouteLanguageRequiresStepsConstraint)
  language?: string;

  @ApiPropertyOptional({ enum: ['default', 'no-store'], default: 'default' })
  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(['default', 'no-store'])
  cacheMode?: 'default' | 'no-store';
}
