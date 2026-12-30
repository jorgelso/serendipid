"use client";

import { useState } from "react";
import { useCreativeAction } from "@/lib/useCreativeAction";

export default function CreativeLimitForm({ limit }: { limit: number }) {
  const { run, busy, error } = useCreativeAction();
  const [value, setValue] = useState(String(limit));
  const amount = Number(value);
  const valid = value.trim() !== "" && amount >= 0 && amount <= 1000;

  return (
    <form
      className="flex flex-wrap items-center gap-2 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) run("/api/creative/limit", { usd: amount });
      }}
    >
      <label data-ui="label" htmlFor="creative-limit" className="font-bold">
        Monthly limit in dollars
      </label>
      <input data-ui="field"
        id="creative-limit"
        type="number"
        min={0}
        max={1000}
        step="any"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        className="w-24 rounded-xl border border-line bg-surface px-3 py-1.5 text-base sm:text-sm"
      />
      <button data-ui="button" data-variant="primary"
        type="submit"
        disabled={busy || !valid || amount === limit}
        className="cursor-pointer rounded-full bg-ink px-4 py-1.5 font-bold text-bg disabled:cursor-default disabled:opacity-40"
      >
        Save
      </button>
      {error && <span data-ui="notice" data-tone="danger" className="text-danger">{error}</span>}
    </form>
  );
}
