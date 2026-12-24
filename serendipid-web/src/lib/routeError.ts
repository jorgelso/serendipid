import { NextResponse } from "next/server";
import { SerendipidApiError } from "./apiClient";

/** The one error mapping every /api route handler shares: a backend failure
 * (SerendipidApiError) keeps its message and status (502 when the backend
 * was unreachable and there is no status), anything else is a generic 500
 * so internals never leak into a response. */
export function errorResponse(err: unknown): NextResponse {
  if (err instanceof SerendipidApiError) {
    return NextResponse.json({ error: err.message }, { status: err.status ?? 502 });
  }
  return NextResponse.json({ error: "Unexpected error." }, { status: 500 });
}
