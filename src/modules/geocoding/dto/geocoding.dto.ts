import { Transform, Type } from 'class-transformer';
import { IsIP, IsInt, IsLatitude, IsLongitude, IsOptional, IsString, Length, Matches, Max, Min } from 'class-validator';

export class AddressSearchDto {
  @Transform(({ value }) => typeof value === 'string' ? value.normalize('NFC').trim().replace(/\s+/g, ' ') : value)
  @IsString() @Length(2, 200) declare q: string;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim().toUpperCase() : value) @Matches(/^[A-Z]{2}$/) countryCode?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10) limit = 5;
}

export class AutocompleteDto {
  @Transform(({ value }) => typeof value === 'string' ? value.normalize('NFC').trim().replace(/\s+/g, ' ') : value)
  @IsString() @Length(3, 200) q!: string;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim().toUpperCase() : value) @Matches(/^[A-Z]{2}$/) countryCode?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10) limit = 5;
}

export class ReverseGeocodingDto {
  @Type(() => Number) @IsLatitude() lat!: number;
  @Type(() => Number) @IsLongitude() lon!: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10) limit = 1;
}

export class IpGeocodingDto {
  @IsIP() ip!: string;
}

export class TimezoneGeocodingDto extends ReverseGeocodingDto {
  @IsOptional() @IsString() @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/) at = new Date().toISOString();
}
