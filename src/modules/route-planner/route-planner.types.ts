export const ROUTE_PLANNER_CONTRACT_VERSION = 1;

export interface PlannerCoordinate {
  latitude: number;
  longitude: number;
}

export interface PlannerTimeWindow {
  startAt: string;
  endAt: string;
}

export interface PlannerPoint {
  location: PlannerCoordinate;
  serviceSeconds: number;
  timeWindows: PlannerTimeWindow[];
}

export interface PlannerAgent {
  id: string;
  start: PlannerCoordinate;
  end?: PlannerCoordinate;
  availabilityWindows: PlannerTimeWindow[];
  skills: string[];
}

export interface PlannerJob {
  id: string;
  point: PlannerPoint;
  requirements: string[];
  priority: number;
}

export interface PlannerShipment {
  id: string;
  pickup: PlannerPoint;
  dropoff: PlannerPoint;
  requirements: string[];
  priority: number;
}

export interface PlannerScenario {
  planStartAt: string;
  planEndAt: string;
  mode: 'drive';
  trafficModel: 'freeFlow' | 'approximated';
  avoid: Array<'tolls' | 'highways' | 'ferries'>;
  agents: PlannerAgent[];
  jobs: PlannerJob[];
  shipments: PlannerShipment[];
}

export interface PlannerProviderConnection {
  id: string;
  billingScopeId: string;
  apiKey: string;
  profileRevision: string;
  deadlineEpochMs: number;
}

export interface PlannerProviderAction {
  kind: 'start' | 'end' | 'job' | 'pickup' | 'delivery';
  jobIndex?: number;
  shipmentIndex?: number;
  waypointIndex?: number;
  arrivalSeconds: number;
  serviceStartSeconds: number;
  serviceSeconds: number;
  originalLocation?: PlannerCoordinate;
  location?: PlannerCoordinate;
}

export interface PlannerProviderAgentPlan {
  agentIndex: number;
  distanceMeters: number;
  travelSeconds: number;
  elapsedSeconds: number;
  actions: PlannerProviderAction[];
}

export interface PlannerProviderResult {
  agentPlans: PlannerProviderAgentPlan[];
  unassignedJobIndexes: number[];
  unassignedShipmentIndexes: number[];
  unusedAgentIndexes: number[];
}

export interface PlannerProvider {
  readonly name: 'geoapify';
  optimizePlan(
    request: PlannerScenario,
    connection: PlannerProviderConnection,
  ): Promise<PlannerProviderResult>;
}

export interface PlannerAction {
  kind: PlannerProviderAction['kind'];
  taskId?: string;
  location?: PlannerCoordinate;
  snappedLocation?: PlannerCoordinate;
  arrivalAt: string;
  serviceStartsAt: string;
  departsAt: string;
}

export interface RoutePlannerResponse {
  data: {
    status: 'complete' | 'partial' | 'unassigned';
    agentPlans: Array<{
      agentId: string;
      distanceMeters: number;
      travelSeconds: number;
      elapsedSeconds: number;
      actions: PlannerAction[];
    }>;
    unusedAgentIds: string[];
    unassignedTasks: Array<{
      taskId: string;
      type: 'job' | 'shipment';
      reason: 'unassigned';
    }>;
  };
  meta: {
    provider: 'geoapify';
    profileRevision: string;
    computedAt: string;
    freshUntil: string | null;
    attribution: string;
  };
}
