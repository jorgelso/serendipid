"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { setWish, useWish } from "@/lib/useWish";

// Where posts are not chosen.
const HIDDEN_ON = ["/creativity/make", "/creativity/projects", "/creativity/costs"];

/** Follows the owner through the section while posts are chosen. */
export default function WishBar() {
  const pathname = usePathname();
  const { wish } = useWish();
  const count = wish.posts.length;
  if (!count || HIDDEN_ON.some((path) => pathname.startsWith(path))) return null;
  return (
    <div className="pointer-events-none sticky bottom-4 z-20 mt-8 flex justify-center">
      <div className="pointer-events-auto flex items-center gap-1 rounded-full bg-ink py-1.5 pl-5 pr-1.5 text-sm text-bg shadow-xl">
        <span>
          {count} {count === 1 ? "post" : "posts"} chosen
        </span>
        <button
          type="button"
          onClick={() => setWish({ ...wish, posts: [] })}
          className="cursor-pointer rounded-full px-3 py-2 underline-offset-2 hover:underline"
        >
          Clear
        </button>
        <Link href="/creativity/make" className="rounded-full bg-bg px-4 py-2 font-bold text-ink">
          Make something
        </Link>
      </div>
    </div>
  );
}
