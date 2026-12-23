import { AppError } from "@/domain/errors";

const IST_TIME_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export interface ParsedOpenHours {
  startMinutes: number;
  endMinutes: number;
  openTime: string;
  closeTime: string;
}

export function parseOpenHours(openHours: string): ParsedOpenHours {
  const match = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/.exec(openHours.trim());
  if (!match) {
    throw new AppError(
      "VALIDATION_ERROR",
      `Invalid opening hours format: ${openHours}`,
    );
  }

  const startHour = Number(match[1]);
  const startMinute = Number(match[2]);
  const endHour = Number(match[3]);
  const endMinute = Number(match[4]);

  if (
    startHour > 23 ||
    startMinute > 59 ||
    endHour > 23 ||
    endMinute > 59
  ) {
    throw new AppError(
      "VALIDATION_ERROR",
      `Invalid opening hours time values: ${openHours}`,
    );
  }

  return {
    startMinutes: startHour * 60 + startMinute,
    endMinutes: endHour * 60 + endMinute,
    openTime: `${match[1]}:${match[2]}`,
    closeTime: `${match[3]}:${match[4]}`,
  };
}

export function getKolkataMinutesSinceMidnight(now: Date): number {
  const parts = IST_TIME_FORMATTER.formatToParts(now);
  const hourPart = parts.find((part) => part.type === "hour")?.value;
  const minutePart = parts.find((part) => part.type === "minute")?.value;

  const hour = Number(hourPart);
  const minute = Number(minutePart);
  return (hour % 24) * 60 + minute;
}

export function isWithinOpenHours(openHours: string, now: Date): boolean {
  const { startMinutes, endMinutes } = parseOpenHours(openHours);
  const currentMinutes = getKolkataMinutesSinceMidnight(now);

  if (startMinutes === endMinutes) {
    return true;
  }

  if (startMinutes < endMinutes) {
    // Standard daytime window: start included, end excluded.
    return currentMinutes >= startMinutes && currentMinutes < endMinutes;
  }

  // Overnight window (e.g. 18:00-02:00): start included, end excluded.
  return currentMinutes >= startMinutes || currentMinutes < endMinutes;
}

export interface OpenState {
  open: boolean;
  reason: string | null;
  opensAt: string;
}

export function getRestaurantOpenState(
  restaurant: { isOpen: boolean; openHours: string },
  now: Date,
): OpenState {
  const { openTime } = parseOpenHours(restaurant.openHours);

  if (!restaurant.isOpen) {
    return {
      open: false,
      opensAt: openTime,
      reason: `Restaurant is currently closed and not accepting orders. Regular hours: ${restaurant.openHours} IST (opens at ${openTime}).`,
    };
  }

  if (!isWithinOpenHours(restaurant.openHours, now)) {
    return {
      open: false,
      opensAt: openTime,
      reason: `Restaurant is currently closed. Opens at ${openTime} IST (hours: ${restaurant.openHours}).`,
    };
  }

  return {
    open: true,
    opensAt: openTime,
    reason: null,
  };
}

export function assertRestaurantOpen(
  restaurant: { id: string; name: string; isOpen: boolean; openHours: string },
  now: Date,
): void {
  const state = getRestaurantOpenState(restaurant, now);
  if (!state.open) {
    throw new AppError(
      "RESTAURANT_CLOSED",
      state.reason ?? `Restaurant ${restaurant.name} is closed. Opens at ${state.opensAt} IST.`,
      {
        restaurantId: restaurant.id,
        opensAt: state.opensAt,
        openHours: restaurant.openHours,
      },
    );
  }
}
