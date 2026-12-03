import type { StyleSpecification } from 'maplibre-gl';
import type { MapStyleOption, MapStylesClient } from '../types';

interface MapStyleDescriptor {
  id: string;
  label: string;
  provider: string;
  usageType: MapStyleOption['usageType'];
  availability: MapStyleOption['availability'];
  availabilityMessage: string | null;
  renderer:
    | { type: 'style-url'; url: string }
    | {
        type: 'raster-tiles';
        tileTemplate: string;
        tileSize: number;
        attribution: string;
      };
}

export function createMapStylesClient(
  baseUrl: string,
  customFetch: typeof fetch = fetch,
): MapStylesClient {
  const root = baseUrl.replace(/\/$/, '');

  return {
    async list() {
      const response = await customFetch(`${root}/maps/styles`, {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      const payload = await response.json().catch(() => ({})) as {
        data?: { styles?: MapStyleDescriptor[] };
        message?: string;
      };
      if (!response.ok) {
        throw new Error(payload.message ?? `Could not load map styles (${response.status}).`);
      }

      return (payload.data?.styles ?? []).map((descriptor): MapStyleOption => {
        const style: string | StyleSpecification = descriptor.renderer.type === 'style-url'
          ? descriptor.renderer.url
          : {
              version: 8,
              sources: {
                [descriptor.id]: {
                  type: 'raster',
                  tiles: [resolveTileTemplate(root, descriptor.renderer.tileTemplate)],
                  tileSize: descriptor.renderer.tileSize,
                  attribution: descriptor.renderer.attribution,
                },
              },
              layers: [{ id: `${descriptor.id}-raster`, type: 'raster', source: descriptor.id }],
            };

        return {
          id: descriptor.id,
          label: descriptor.label,
          provider: descriptor.provider,
          usageType: descriptor.usageType,
          availability: descriptor.availability,
          availabilityMessage: descriptor.availabilityMessage,
          style,
        };
      });
    },
  };
}

function resolveTileTemplate(baseUrl: string, template: string): string {
  if (/^https?:\/\//i.test(template)) return template;
  return `${baseUrl}${template.startsWith('/') ? template : `/${template}`}`;
}
