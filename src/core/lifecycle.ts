import type { OrderStatus } from "./types";

export interface TimelineEntry {
  status: Exclude<OrderStatus, "CANCELLED">;
  at: string;
  reached: boolean;
}

export interface DerivedOrderState {
  status: OrderStatus;
  canCancel: boolean;
  minutesLeft: number;
  timeline: TimelineEntry[];
}

const STAGE_FRACTIONS: ReadonlyArray<{
  status: Exclude<OrderStatus, "CANCELLED">;
  fraction: number;
}> = [
  { status: "PLACED", fraction: 0.0 },
  { status: "ACCEPTED", fraction: 0.1 },
  { status: "PREPARING", fraction: 0.25 },
  { status: "OUT_FOR_DELIVERY", fraction: 0.6 },
  { status: "DELIVERED", fraction: 1.0 },
];

export function canCancelStatus(status: OrderStatus): boolean {
  return status === "PLACED" || status === "ACCEPTED";
}

/**
 * Pure function of placedAt, ETA, and simulation speed.
 * Survives serverless restarts with no cron job or mutable status column.
 */
export function deriveOrderState(params: {
  placedAt: Date;
  cancelledAt: Date | null;
  etaMinutes: number;
  simSpeed: number;
  now?: Date;
}): DerivedOrderState {
  const { placedAt, cancelledAt, etaMinutes, simSpeed } = params;
  const now = params.now ?? new Date();
  const safeSpeed = simSpeed > 0 ? simSpeed : 1;
  const safeEta = Math.max(1, etaMinutes);
  const totalRealMs = (safeEta * 60_000) / safeSpeed;

  const timeline: TimelineEntry[] = STAGE_FRACTIONS.map(({ status, fraction }) => {
    const atMs = placedAt.getTime() + totalRealMs * fraction;
    return {
      status,
      at: new Date(atMs).toISOString(),
      reached: cancelledAt === null && now.getTime() >= atMs,
    };
  });

  if (cancelledAt !== null) {
    return {
      status: "CANCELLED",
      canCancel: false,
      minutesLeft: 0,
      timeline,
    };
  }

  const elapsedMs = Math.max(0, now.getTime() - placedAt.getTime());
  const progress = elapsedMs / totalRealMs;

  let status: Exclude<OrderStatus, "CANCELLED"> = "PLACED";
  for (const stage of STAGE_FRACTIONS) {
    if (progress >= stage.fraction) {
      status = stage.status;
    }
  }

  const remainingRealMs = Math.max(0, totalRealMs - elapsedMs);
  const minutesLeft = status === "DELIVERED" ? 0 : Math.ceil((remainingRealMs * safeSpeed) / 60_000);

  return {
    status,
    canCancel: canCancelStatus(status),
    minutesLeft,
    timeline,
  };
}
