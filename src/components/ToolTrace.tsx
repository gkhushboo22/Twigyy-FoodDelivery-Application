"use client";

import { useState } from "react";

export interface ToolTraceItem {
  toolName: string;
  input: Record<string, unknown>;
  summary: string;
  isError: boolean;
}

export function ToolTrace({ calls }: { calls: ToolTraceItem[] }) {
  const [open, setOpen] = useState(false);

  if (calls.length === 0) {
    return null;
  }

  const errorCount = calls.filter((c) => c.isError).length;

  return (
    <div className="mb-2 rounded-md border border-neutral-200 bg-neutral-50 text-xs">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center justify-between px-3 py-1.5 text-left font-medium text-neutral-700 hover:bg-neutral-100"
      >
        <span>
          {calls.length} tool {calls.length === 1 ? "call" : "calls"}
          {errorCount > 0 ? ` · ${errorCount} blocked/error` : ""}
        </span>
        <span className="text-neutral-500">{open ? "Hide" : "Show"}</span>
      </button>

      {open ? (
        <ul className="divide-y divide-neutral-200 border-t border-neutral-200">
          {calls.map((call, index) => (
            <li key={`${call.toolName}-${index}`} className="px-3 py-2">
              <div className="flex items-center gap-2">
                <code className="rounded bg-white px-1.5 py-0.5 font-semibold text-neutral-900 ring-1 ring-neutral-200">
                  {call.toolName}
                </code>
                <span
                  className={
                    call.isError
                      ? "rounded bg-red-100 px-1.5 py-0.5 font-medium text-red-700"
                      : "rounded bg-green-100 px-1.5 py-0.5 font-medium text-green-700"
                  }
                >
                  {call.isError ? "blocked" : "ok"}
                </span>
              </div>
              {Object.keys(call.input).length > 0 ? (
                <p className="mt-1 break-all text-neutral-500">
                  Input: {JSON.stringify(call.input)}
                </p>
              ) : null}
              <p className="mt-0.5 text-neutral-700">{call.summary}</p>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
