// Server-only, like apiClient.ts: the calls to the backend's /personal routes
// (the Life and Style sections). Never import this from a "use client"
// component; client code goes through src/app/api/personal/*.

import { SerendipidApiError } from "./apiClient";
import { getConfig } from "./config";
import type {
  FeedbackBody,
  LifeClaims,
  LifeNow,
  LifePractices,
  PersonalDocument,
  PersonalQuestion,
  PersonalSection,
  PersonalStatus,
  StylePieces,
  StyleOutfits,
  StyleReferences,
  StyleUpload,
  UploadKind,
  UploadResult,
} from "@/types/personal";

const UPLOAD_TIMEOUT_MS = 120_000;

async function call(path: string, init: RequestInit = {}, timeoutMs?: number): Promise<Response> {
  const config = getConfig();
  let res: Response;
  try {
    res = await fetch(`${config.apiUrl}/personal${path}`, {
      ...init,
      headers: { "X-API-Key": config.apiKey, ...init.headers },
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs ?? config.requestTimeoutMs),
    });
  } catch {
    throw new SerendipidApiError(`Could not reach the backend at ${config.apiUrl}. Check that it's running.`);
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    const detail = typeof body?.detail === "string" ? body.detail : `The backend answered ${res.status}.`;
    throw new SerendipidApiError(detail, res.status);
  }
  return res;
}

async function get<T>(path: string): Promise<T> {
  return (await (await call(path)).json()) as T;
}

function sendJson(path: string, method: string, body: unknown): Promise<Response> {
  return call(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

/** `available: false` when the backend has no workspace, or is too old to know these routes. */
export async function fetchPersonalStatus(): Promise<PersonalStatus> {
  try {
    return await get<PersonalStatus>("/status");
  } catch (err) {
    if (err instanceof SerendipidApiError && err.status === 404) return { available: false };
    throw err;
  }
}

export async function fetchPersonalDocument(name: string): Promise<PersonalDocument | null> {
  try {
    return (await get<{ document: PersonalDocument }>(`/documents/${encodeURIComponent(name)}`)).document;
  } catch (err) {
    if (err instanceof SerendipidApiError && err.status === 404) return null;
    throw err;
  }
}

export async function fetchLifeNow(): Promise<LifeNow | null> {
  return (await get<{ now: LifeNow | null }>("/life/now")).now;
}

export function fetchLifePractices(): Promise<LifePractices> {
  return get<LifePractices>("/life/practices");
}

export function fetchLifeClaims(): Promise<LifeClaims> {
  return get<LifeClaims>("/life/claims");
}

export async function fetchPersonalQuestions(section: PersonalSection): Promise<PersonalQuestion[]> {
  return (await get<{ questions: PersonalQuestion[] }>(`/questions?section=${section}`)).questions;
}

export function fetchStyleReferences(): Promise<StyleReferences> {
  return get<StyleReferences>("/style/references");
}

/** Empty when the backend is too old to know the route. */
export async function fetchStyleOutfits(): Promise<StyleOutfits> {
  try {
    return await get<StyleOutfits>("/style/outfits");
  } catch (err) {
    if (err instanceof SerendipidApiError && err.status === 404) return { outfits: [], marks: {}, outfits_for: "both", view: "drawing" };
    throw err;
  }
}

export function fetchStylePieces(): Promise<StylePieces> {
  return get<StylePieces>("/style/pieces");
}

export async function fetchStyleUploads(kind?: UploadKind): Promise<StyleUpload[]> {
  return (await get<{ uploads: StyleUpload[] }>(`/uploads${kind ? `?kind=${kind}` : ""}`)).uploads;
}

export async function sendPersonalFeedback(body: FeedbackBody): Promise<void> {
  await sendJson("/feedback", "POST", body);
}

export async function sendStyleUploads(form: FormData): Promise<UploadResult[]> {
  const res = await call("/uploads", { method: "POST", body: form }, UPLOAD_TIMEOUT_MS);
  return ((await res.json()) as { results: UploadResult[] }).results;
}

export async function changeStyleUpload(id: string, change: { note?: string; source?: string; kind?: UploadKind }): Promise<void> {
  await sendJson(`/uploads/${encodeURIComponent(id)}`, "PATCH", change);
}

export async function removeStyleUpload(id: string): Promise<void> {
  await call(`/uploads/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** Streams one picture (an uploaded one, or a contact sheet) to the browser.
 * `segments` are path parts under /personal, each sent encoded. Private
 * pictures: the browser may keep them, a shared cache may not. */
export async function proxyPersonalFile(segments: string[]): Promise<Response> {
  if (segments.some((s) => s === "" || s === "." || s === ".." || s.includes("/") || s.includes("\\"))) {
    return new Response("Not found", { status: 404 });
  }
  const config = getConfig();
  const upstream = await fetch(`${config.apiUrl}/personal/${segments.map(encodeURIComponent).join("/")}`, {
    headers: { "X-API-Key": config.apiKey },
    cache: "no-store",
  });
  if (!upstream.ok || !upstream.body) {
    return new Response("Not found", { status: upstream.status === 401 ? 502 : 404, headers: { "Cache-Control": "no-store" } });
  }
  const type = upstream.headers.get("content-type") ?? "";
  if (!type.startsWith("image/")) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  const headers = new Headers({
    "Content-Type": type,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cache-Control": "private, max-age=86400",
  });
  const length = upstream.headers.get("content-length");
  if (length) headers.set("Content-Length", length);
  return new Response(upstream.body, { status: 200, headers });
}

/** The ISO week a day falls in, such as "2026-W53": the key weekly ticks are stored under. */
export function isoWeek(day: Date): string {
  const date = new Date(Date.UTC(day.getFullYear(), day.getMonth(), day.getDate()));
  const weekday = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - weekday);
  const yearStart = Date.UTC(date.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((date.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}
