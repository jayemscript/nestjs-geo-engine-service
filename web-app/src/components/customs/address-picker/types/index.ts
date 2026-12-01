export interface AddressCountry {
  countryCode: string;
  country: string;
}

export interface AddressArea {
  id: string;
  code: string;
  key: string;
  hierarchy: number;
  value: string;
  country: string;
  countryCode: string;
  parentCode: string | null;
}

export interface AddressAreaPage {
  items: AddressArea[];
  nextOffset: number | null;
}

export interface AddressAreaDetails extends AddressArea {
  ancestors: AddressArea[];
}

export interface AddressPickerSelection {
  country: AddressCountry;
  areas: AddressArea[];
}

export interface AddressPickerInitialSelection {
  countryCode: string;
  areaCode?: string;
}

export interface AddressPickerClient {
  listCountries(signal?: AbortSignal): Promise<AddressCountry[]>;
  browseAreas(countryCode: string, options: { parentCode?: string; offset?: number; limit?: number }, signal?: AbortSignal): Promise<AddressAreaPage>;
  getArea(countryCode: string, areaCode: string, signal?: AbortSignal): Promise<AddressAreaDetails>;
}

export interface AddressPickerProps {
  client: AddressPickerClient;
  initialSelection?: AddressPickerInitialSelection;
  onChange?: (selection: AddressPickerSelection | null) => void;
  className?: string;
  disabled?: boolean;
}
