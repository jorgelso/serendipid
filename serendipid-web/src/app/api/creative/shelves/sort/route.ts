import { NextResponse } from "next/server";
import { fetchShelves, startShelfSort } from "@/lib/apiClient";
import { invalidateCache } from "@/lib/cache";
import { errorResponse } from "@/lib/routeError";

/** Starts sorting the posts that are not on a shelf yet. */
export async function POST() {
  try {
    const result = await startShelfSort();
    // The shelves are joined with the cached export, which may predate the
    // posts being sorted now.
    invalidateCache();
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}

/** Polled by ShelfSortNotice while a sort runs. */
export async function GET() {
  try {
    const { unsorted, sorting, error } = await fetchShelves();
    return NextResponse.json({ unsorted, sorting, sortError: error });
  } catch (err) {
    return errorResponse(err);
  }
}
