"use client";

import { useEffect, useRef, useState } from "react";

interface OrderState {
  id: string;
  status: string;
  total: number;
  etaMinutes: number;
  address: string;
  placedAt: string;
  cancelledAt: string | null;
  items?: Array<{
    dishId: string;
    name: string;
    price: number;
    quantity: number;
  }>;
  timeline: Array<{
    status: string;
    at: string;
    completed: boolean;
  }>;
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  if (mins === 0) return `${secs}s`;
  return `${mins}m ${String(secs).padStart(2, "0")}s`;
}

function statusBadgeClass(status: string): string {
  if (status === "CANCELLED") {
    return "rounded-full bg-red-600 px-2.5 py-0.5 text-xs font-medium text-white";
  }
  if (status === "DELIVERED") {
    return "rounded-full bg-green-700 px-2.5 py-0.5 text-xs font-medium text-white";
  }
  return "rounded-full bg-neutral-900 px-2.5 py-0.5 text-xs font-medium text-white";
}

export function OrderStatusCard({
  orderId,
  onTerminal,
}: {
  orderId: string;
  onTerminal?: () => void;
}) {
  const [order, setOrder] = useState<OrderState | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [error, setError] = useState<string | null>(null);
  const [liveConnected, setLiveConnected] = useState(false);
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const onTerminalRef = useRef(onTerminal);

  useEffect(() => {
    onTerminalRef.current = onTerminal;
  }, [onTerminal]);

  useEffect(() => {
    let active = true;
    let terminal = false;
    let eventSource: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let clockTimer: ReturnType<typeof setInterval> | null = null;

    function closeSource() {
      if (eventSource) {
        eventSource.close();
        eventSource = null;
      }
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    }

    function stopAll() {
      closeSource();
      if (clockTimer) {
        clearInterval(clockTimer);
        clockTimer = null;
      }
      if (active) {
        setLiveConnected(false);
      }
    }

    function scheduleReconnect(delayMs: number) {
      if (!active || terminal) return;
      closeSource();
      reconnectTimer = setTimeout(() => {
        connect();
      }, delayMs);
    }

    function connect() {
      if (!active || terminal) return;
      closeSource();

      const es = new EventSource(`/api/orders/${encodeURIComponent(orderId)}/events`);
      eventSource = es;

      es.onopen = () => {
        if (active) setLiveConnected(true);
      };

      es.addEventListener("status", (evt: Event) => {
        if (!active) return;
        try {
          const data = JSON.parse((evt as MessageEvent<string>).data) as OrderState;
          setOrder(data);
          setNowMs(Date.now());
          setError(null);
          if (data.status === "DELIVERED" || data.status === "CANCELLED") {
            terminal = true;
            stopAll();
            onTerminalRef.current?.();
          }
        } catch {
          setError("Could not parse order status update.");
        }
      });

      es.addEventListener("reconnect", (evt: Event) => {
        if (!active || terminal) return;
        let retryMs = 1_000;
        try {
          const payload = JSON.parse((evt as MessageEvent<string>).data) as {
            retryMs?: number;
          };
          if (typeof payload.retryMs === "number" && payload.retryMs >= 250) {
            retryMs = payload.retryMs;
          }
        } catch {
          // Use default retry delay.
        }
        setLiveConnected(false);
        scheduleReconnect(retryMs);
      });

      es.onerror = () => {
        if (!active || terminal) return;
        setLiveConnected(false);
        scheduleReconnect(3_000);
      };
    }

    connect();
    clockTimer = setInterval(() => {
      setNowMs(Date.now());
    }, 1_000);

    return () => {
      active = false;
      stopAll();
    };
  }, [orderId]);

  async function handleCancel() {
    setCancelling(true);
    setError(null);
    try {
      const res = await fetch(`/api/orders/${orderId}/cancel`, { method: "POST" });
      const data = (await res.json()) as OrderState & {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(data.error?.message ?? "Could not cancel order.");
        return;
      }
      setOrder(data);
      setConfirmingCancel(false);
      setNowMs(Date.now());
      onTerminal?.();
    } catch {
      setError("Network error while cancelling.");
    } finally {
      setCancelling(false);
    }
  }

  if (!order) {
    return (
      <div className="rounded-xl border border-neutral-200 bg-white p-4 text-xs text-neutral-500">
        {error ?? "Loading order status..."}
      </div>
    );
  }

  const isTerminal =
    order.status === "DELIVERED" || order.status === "CANCELLED";
  const canCancel = order.status === "PLACED" || order.status === "ACCEPTED";

  const placedMs = new Date(order.placedAt).getTime();
  const elapsedMs = Math.max(0, nowMs - placedMs);
  const nextStep = !isTerminal
    ? order.timeline.find((step) => !step.completed) ?? null
    : null;
  const nextInMs = nextStep
    ? Math.max(0, new Date(nextStep.at).getTime() - nowMs)
    : 0;

  let summaryText = `₹${order.total}`;
  if (order.status === "CANCELLED") {
    summaryText += order.cancelledAt
      ? ` · Cancelled at ${formatTime(order.cancelledAt)}`
      : " · Cancelled";
  } else if (order.status === "DELIVERED") {
    const deliveredStep = order.timeline.find((s) => s.status === "DELIVERED");
    summaryText += deliveredStep
      ? ` · Delivered at ${formatTime(deliveredStep.at)}`
      : " · Delivered";
  } else {
    summaryText += ` · ETA ~${order.etaMinutes} min · Placed ${formatTime(order.placedAt)}`;
  }

  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">
            {isTerminal ? "Past Order" : "Current Order"}
          </h3>
          {order.items && order.items.length > 0 ? (
            <p className="mt-0.5 text-xs text-neutral-700">
              {order.items
                .map((item) => `${item.quantity}× ${item.name}`)
                .join(", ")}
            </p>
          ) : null}
          <p className="text-xs text-neutral-500">{summaryText}</p>
        </div>
        <span className={statusBadgeClass(order.status)}>
          {order.status.replaceAll("_", " ")}
        </span>
      </div>

      {!isTerminal ? (
        <p className="mt-2 flex items-center justify-between gap-2 rounded-md bg-neutral-50 px-2.5 py-1.5 text-[11px] text-neutral-600">
          <span>
            {formatDuration(elapsedMs)} elapsed
            {nextStep
              ? ` · ${nextStep.status.replaceAll("_", " ")} in ${formatDuration(nextInMs)}`
              : ""}
          </span>
          {liveConnected ? (
            <span className="flex items-center gap-1 text-[10px] font-medium text-green-700">
              <span className="inline-block h-1.5 w-1.5 rounded-full bg-green-600" />
              Live
            </span>
          ) : null}
        </p>
      ) : null}

      <ol className="mt-3 space-y-1.5 text-xs">
        {(order.status === "CANCELLED"
          ? order.timeline.filter((step) => step.completed)
          : order.timeline
        ).map((step) => (
          <li key={step.status} className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <span
                className={
                  step.completed
                    ? "inline-block h-2 w-2 rounded-full bg-green-600"
                    : "inline-block h-2 w-2 rounded-full bg-neutral-300"
                }
              />
              <span
                className={
                  step.completed
                    ? "font-medium text-neutral-900"
                    : "text-neutral-400"
                }
              >
                {step.status.replaceAll("_", " ")}
              </span>
            </span>
            <span className="tabular-nums text-[11px] text-neutral-400">
              {formatTime(step.at)}
            </span>
          </li>
        ))}
        {order.status === "CANCELLED" ? (
          <li className="flex items-center justify-between gap-2 pt-0.5">
            <span className="flex items-center gap-2">
              <span className="inline-block h-2 w-2 rounded-full bg-red-600" />
              <span className="font-medium text-red-700">CANCELLED</span>
            </span>
            <span className="tabular-nums text-[11px] text-red-400">
              {order.cancelledAt ? formatTime(order.cancelledAt) : ""}
            </span>
          </li>
        ) : null}
      </ol>

      {error ? <p className="mt-2 text-xs text-red-600">{error}</p> : null}

      {canCancel ? (
        confirmingCancel ? (
          <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs">
            <p className="font-medium text-red-900">
              Are you sure you want to cancel this order?
            </p>
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                disabled={cancelling}
                onClick={handleCancel}
                className="flex-1 rounded-md bg-red-600 px-3 py-1.5 font-medium text-white hover:bg-red-700 disabled:opacity-50"
              >
                {cancelling ? "Cancelling..." : "Yes, cancel"}
              </button>
              <button
                type="button"
                disabled={cancelling}
                onClick={() => setConfirmingCancel(false)}
                className="flex-1 rounded-md border border-neutral-300 bg-white px-3 py-1.5 font-medium text-neutral-700 hover:bg-neutral-100 disabled:opacity-50"
              >
                Keep order
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            disabled={cancelling}
            onClick={() => {
              setError(null);
              setConfirmingCancel(true);
            }}
            className="mt-3 w-full rounded-md border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
          >
            Cancel order
          </button>
        )
      ) : null}
    </div>
  );
}
