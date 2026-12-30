"use client";

import { useState } from "react";
import type { CreativeCardData } from "@/lib/creative";
import CreativeCard from "./CreativeCard";

const PAGE_SIZE = 40;

export default function CreativeGrid({ cards }: { cards: CreativeCardData[] }) {
  const [shown, setShown] = useState(PAGE_SIZE);
  return (
    <>
      <div data-ui="feed" className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4">
        {cards.slice(0, shown).map((card) => (
          <CreativeCard key={card.shortcode} card={card} />
        ))}
      </div>
      {cards.length > shown && (
        <div className="mt-6 text-center">
          <button data-ui="button" data-variant="secondary"
            type="button"
            onClick={() => setShown((n) => n + PAGE_SIZE)}
            className="cursor-pointer rounded-full border border-line px-5 py-2 text-sm font-bold transition-colors hover:bg-surface-2"
          >
            Show more ({cards.length - shown} left)
          </button>
        </div>
      )}
    </>
  );
}
