import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { ProviderBudgetService } from './provider-budget.service';

describe('ProviderBudgetService', () => {
  const transaction = jest.fn();
  const dataSource = { transaction } as unknown as DataSource;
  const config = {
    get: jest.fn((key: string) =>
      key === 'GEOAPIFY_ROUTING_METERING_RETENTION_DAYS' ? '90' : undefined,
    ),
  } as unknown as ConfigService;
  const service = new ProviderBudgetService(dataSource, config);

  beforeEach(() => transaction.mockReset());

  it('reserves the configured per-request credit ceiling before provider dispatch', () => {
    expect(
      service.calculateMaximumReservation({ maximumCreditsPerRoute: 8 } as never),
    ).toBe(8);
  });

  it('uses one provider daily window while labeling matrix attempts separately', async () => {
    const manager = {
      query: jest.fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([[{ id: 'shared-window' }], 1])
        .mockResolvedValueOnce([[{ id: 'matrix-app-window' }], 1])
        .mockResolvedValueOnce([{ sequence: '42' }]),
    };
    transaction.mockImplementation(async (run: (value: typeof manager) => unknown) => run(manager));

    const reservation = await service.reserve(
      'application-id',
      4,
      { ...({} as never), billingScopeId: 'geoapify-default', maximumCreditsPerRoute: 8 },
      'route-matrix',
    );

    expect(reservation.budgetWindowId).toBe('shared-window');
    expect(reservation.applicationBudgetWindowId).toBe('matrix-app-window');
    expect(manager.query.mock.calls[0][0]).toContain("NULL, 'provider-shared'");
    expect(manager.query.mock.calls[2][0]).toContain("operation = 'provider-shared'");
    expect(manager.query.mock.calls[3][1]).toEqual([
      'geoapify-default', 'application-id', expect.any(Date), 4, 'route-matrix',
    ]);
    expect(manager.query.mock.calls[4][1]).toEqual([
      expect.any(String), 'shared-window', 'matrix-app-window', 'application-id', 'route-matrix', 4,
    ]);
  });

  it('fails closed until an operator verifies the per-request credit bound', () => {
    const values = new Map([
      ['GEOAPIFY_ROUTING_DAILY_CREDIT_LIMIT', '100'],
      ['GEOAPIFY_ROUTING_MAX_CREDITS_PER_REQUEST', '8'],
      ['GEOAPIFY_ROUTING_MAX_DISTANCE_METERS', '50000'],
      ['GEOAPIFY_ROUTING_CREDIT_BOUND_VERIFIED', 'false'],
    ]);
    const unverified = new ProviderBudgetService(
      dataSource,
      {
        get: jest.fn((key: string, fallback?: string) => values.get(key) ?? fallback),
      } as never,
    );

    expect(() => unverified.getConfiguration()).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({ code: 'ROUTING_BUDGET_NOT_CONFIGURED' }),
      }),
    );
  });

  it('settles both budget windows once and leaves a repeated settlement unchanged', async () => {
    const manager = {
      query: jest.fn().mockResolvedValueOnce([
        {
          budget_window_id: 'global-window',
          application_budget_window_id: 'app-window',
          admitted_credits: 4,
        },
      ]).mockResolvedValue([]),
    };
    transaction.mockImplementation(async (run: (value: typeof manager) => unknown) => run(manager));

    const reservation = {
      attemptId: 'attempt-id',
      budgetWindowId: 'global-window',
      applicationBudgetWindowId: 'app-window',
      billingScopeId: 'billing-scope',
      admittedCredits: 4,
      sequence: '1',
    };

    await service.settle(reservation, 2);
    await service.settle(reservation, 2);

    expect(manager.query).toHaveBeenCalledTimes(4);
    expect(manager.query.mock.calls[0][0]).toContain("status = 'sent'");
    expect(manager.query.mock.calls[1][1]).toEqual(['global-window', 4, 2]);
    expect(manager.query.mock.calls[2][1]).toEqual(['app-window', 4, 2]);
  });

  it('releases a confirmed pre-connect failure from both reserved budgets', async () => {
    const manager = {
      query: jest.fn().mockResolvedValueOnce([
        {
          budget_window_id: 'global-window',
          application_budget_window_id: 'app-window',
          admitted_credits: 4,
        },
      ]).mockResolvedValue([]),
    };
    transaction.mockImplementation(async (run: (value: typeof manager) => unknown) => run(manager));

    await expect(service.releaseConfirmedUnsent({
      attemptId: 'attempt-id',
      budgetWindowId: 'global-window',
      applicationBudgetWindowId: 'app-window',
      billingScopeId: 'billing-scope',
      admittedCredits: 4,
      sequence: '1',
    })).resolves.toBe(true);

    expect(manager.query).toHaveBeenCalledTimes(3);
    expect(manager.query.mock.calls[0][0]).toContain("status IN ('reserved', 'sent')");
    expect(manager.query.mock.calls[1][1]).toEqual(['global-window', 4]);
    expect(manager.query.mock.calls[2][1]).toEqual(['app-window', 4]);
  });

  it('purges metering in bounded batches using the configured retention window', async () => {
    const manager = { query: jest.fn().mockResolvedValue([]) };
    transaction.mockImplementation(async (run: (value: typeof manager) => unknown) => run(manager));

    await service.purgeExpiredMetering();

    expect(manager.query).toHaveBeenCalledTimes(2);
    expect(manager.query.mock.calls[0][0]).toContain('LIMIT 1000');
    expect(manager.query.mock.calls[0][0]).toContain('FOR UPDATE SKIP LOCKED');
    expect(manager.query.mock.calls[1][0]).toContain('LIMIT 500');
    const cutoff = manager.query.mock.calls[0][1][0] as Date;
    expect(cutoff).toBeInstanceOf(Date);
    expect(config.get).toHaveBeenCalledWith('GEOAPIFY_ROUTING_METERING_RETENTION_DAYS');
  });
});
