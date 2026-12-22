/** Liveness of the web app itself: `GET /api/healthz` → 200. */
export const dynamic = "force-dynamic";

export function GET(): Response {
  return Response.json({ status: "ok", service: "idrisi-web" });
}
