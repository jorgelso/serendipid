import { NextResponse } from "next/server";
import { fetchCreativeStatus } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";

/** Whether the backend answers, asked before a page that is waiting for something loads its data again. */
export async function GET() {
  try {
    await fetchCreativeStatus();
    return NextResponse.json({});
  } catch (err) {
    return errorResponse(err);
  }
}
