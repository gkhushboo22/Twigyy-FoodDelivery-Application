"use client";

export interface CartPanelItem {
  dishId: string;
  name: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
  vegType: string;
  jainFriendly: boolean;
  allergens: string[];
}

export interface CartPanelState {
  restaurantId: string | null;
  restaurantName: string | null;
  excludeAllergens: string[];
  items: CartPanelItem[];
  total: number;
  etaMinutes: number | null;
  warnings: string[];
}

export function CartPanel({
  cart,
  chatExclusions,
  maxTotal,
  busy,
  onAdjustQuantity,
}: {
  cart: CartPanelState | null;
  chatExclusions: string[];
  maxTotal: number | null;
  busy: boolean;
  onAdjustQuantity: (dishId: string, quantity: number) => void;
}) {
  const activeAllergens = [
    ...new Set([...(cart?.excludeAllergens ?? []), ...chatExclusions]),
  ];

  return (
    <aside className="flex flex-col gap-4 rounded-xl border border-neutral-200 bg-white p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold">Live Cart</h2>
        {cart?.etaMinutes !== null && cart?.etaMinutes !== undefined ? (
          <span className="rounded-full bg-neutral-100 px-2.5 py-0.5 text-xs text-neutral-700">
            ~{cart.etaMinutes} min
          </span>
        ) : null}
      </div>

      {activeAllergens.length > 0 || maxTotal !== null ? (
        <div className="flex flex-wrap gap-1.5 text-xs">
          {activeAllergens.map((term) => (
            <span
              key={term}
              className="rounded-full bg-amber-100 px-2 py-0.5 font-medium text-amber-800"
            >
              No {term}
            </span>
          ))}
          {maxTotal !== null ? (
            <span className="rounded-full bg-blue-100 px-2 py-0.5 font-medium text-blue-800">
              Max ₹{maxTotal}
            </span>
          ) : null}
        </div>
      ) : null}

      {!cart || cart.items.length === 0 ? (
        <p className="text-sm text-neutral-500">
          Your cart is empty. Ask Genie to search dishes or add something to get started.
        </p>
      ) : (
        <>
          <p className="text-xs font-medium text-neutral-600">
            {cart.restaurantName ?? cart.restaurantId}
          </p>
          <ul className="divide-y divide-neutral-100 text-sm">
            {cart.items.map((item) => (
              <li key={item.dishId} className="flex items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <p className="truncate font-medium text-neutral-900">{item.name}</p>
                  <p className="text-xs text-neutral-500">
                    ₹{item.unitPrice} · {item.vegType}
                    {item.jainFriendly ? " · jain" : ""}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onAdjustQuantity(item.dishId, item.quantity - 1)}
                    className="h-6 w-6 rounded border border-neutral-300 text-xs hover:bg-neutral-100 disabled:opacity-50"
                    aria-label={`Decrease quantity of ${item.name}`}
                  >
                    −
                  </button>
                  <span className="w-5 text-center text-xs font-medium">{item.quantity}</span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onAdjustQuantity(item.dishId, item.quantity + 1)}
                    className="h-6 w-6 rounded border border-neutral-300 text-xs hover:bg-neutral-100 disabled:opacity-50"
                    aria-label={`Increase quantity of ${item.name}`}
                  >
                    +
                  </button>
                </div>
                <span className="w-12 text-right font-medium">₹{item.lineTotal}</span>
              </li>
            ))}
          </ul>

          <div className="flex items-center justify-between border-t border-neutral-200 pt-3 text-sm font-semibold">
            <span>Total</span>
            <span>₹{cart.total}</span>
          </div>

          {cart.warnings.length > 0 ? (
            <div className="space-y-1 rounded-md border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
              {cart.warnings.map((warning, idx) => (
                <p key={idx}>{warning}</p>
              ))}
            </div>
          ) : null}
        </>
      )}
    </aside>
  );
}
