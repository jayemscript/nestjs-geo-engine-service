import { GeoapifyRoutePlannerProvider } from './geoapify-route-planner.provider';
import type { PlannerScenario } from '../../modules/route-planner/route-planner.types';

describe('GeoapifyRoutePlannerProvider', () => {
  const originalFetch = global.fetch;
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('sends Geoapify relative windows and maps provider indexes into normalized actions', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({
      type: 'FeatureCollection',
      properties: { issues: {} },
      features: [{
        type: 'Feature',
        geometry: { type: 'MultiLineString', coordinates: [] },
        properties: {
          agent_index: 0,
          distance: 2_700,
          time: 200,
          total_time: 260,
          start_time: 0,
          end_time: 260,
          waypoints: [
            {
              location: [121.024, 14.536],
              start_time: 0,
            },
            {
              original_location: [121.03, 14.54],
              location: [121.03001, 14.54001],
              start_time: 180,
            },
          ],
          actions: [
            {
              type: 'start',
              start_time: 0,
              duration: 0,
              waypoint_index: 0,
            },
            {
              type: 'job',
              job_index: 0,
              job_id: 'job-1',
              start_time: 200,
              duration: 60,
              waypoint_index: 1,
            },
          ],
        },
      }],
    }), { status: 200, headers: { 'content-type': 'application/json' } }));
    const request: PlannerScenario = {
      planStartAt: '2027-01-01T09:00:00.000Z',
      planEndAt: '2027-01-01T10:00:00.000Z',
      mode: 'drive',
      trafficModel: 'freeFlow',
      avoid: [],
      agents: [{
        id: 'agent-1',
        start: { latitude: 14.536, longitude: 121.024 },
        availabilityWindows: [{
          startAt: '2027-01-01T09:00:00.000Z',
          endAt: '2027-01-01T10:00:00.000Z',
        }],
        skills: [],
      }],
      jobs: [{
        id: 'job-1',
        point: {
          location: { latitude: 14.54, longitude: 121.03 },
          serviceSeconds: 60,
          timeWindows: [{
            startAt: '2027-01-01T09:02:00.000Z',
            endAt: '2027-01-01T09:30:00.000Z',
          }],
        },
        requirements: [],
        priority: 0,
      }],
      shipments: [],
    };
    const provider = new GeoapifyRoutePlannerProvider();

    const result = await provider.optimizePlan(request, {
      id: 'geoapify-default',
      billingScopeId: 'geoapify-default',
      apiKey: 'private-key',
      profileRevision: 'geoapify-routing-v1',
      deadlineEpochMs: Date.now() + 10_000,
    });

    const [input, options] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(input.searchParams.get('apiKey')).toBe('private-key');
    expect(JSON.parse(String(options.body))).toMatchObject({
      mode: 'drive',
      agents: [{ id: 'agent-1', time_windows: [[0, 3_600]] }],
      jobs: [{
        id: 'job-1',
        time_windows: [[120, 1_800]],
        duration: 60,
      }],
    });
    expect(result.agentPlans[0].actions[1]).toMatchObject({
      kind: 'job',
      jobIndex: 0,
      arrivalSeconds: 180,
      serviceStartSeconds: 200,
      serviceSeconds: 60,
    });
  });
});

