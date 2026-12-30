"use client";

import { useState } from "react";
import type { ClientPost, RatingTier } from "@/types/domain";
import { Failed } from "./Marks";

const SCALES = [
  { field: "enjoyment_rating", name: "enjoyed it" },
  { field: "perceived_importance_rating", name: "it matters to me" },
] as const;
const TIERS = ["liked", "loved"] as const;

type Rated = Partial<Pick<ClientPost, (typeof SCALES)[number]["field"]>>;

/** The owner's two scales, each liked or loved. Pressing the set one takes it
 * back. The same route as RatingControls. */
export default function Rating({ post, onSaved }: { post: ClientPost; onSaved: (edits: Rated) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function rate(field: keyof Rated, next: RatingTier) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/update-post", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shortcode: post.shortcode, [field]: next }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Couldn't save rating.");
      onSaved({ [field]: next });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save rating.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {SCALES.map(({ field, name }) => (
        <div key={field} className="atl-rate" role="group" aria-label={name}>
          <span className="atl-rate-name">{name}</span>
          {TIERS.map((tier) => (
            <button key={tier} type="button" disabled={busy} aria-pressed={post[field] === tier} onClick={() => rate(field, post[field] === tier ? null : tier)}>
              {tier}
            </button>
          ))}
        </div>
      ))}
      {error && <Failed>{error}</Failed>}
    </>
  );
}
