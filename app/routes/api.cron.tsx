import type { LoaderFunctionArgs } from "react-router";
import { safeEqual } from "../lib/crypto.server";
import { runScheduled } from "../services/cron.server";

/**
 * Hourly scheduler. Vercel Cron calls GET /api/cron with
 * "Authorization: Bearer $CRON_SECRET" (see vercel.json).
 */
// Vercel: let the hourly job run up to 5 minutes (Pro plan; Hobby caps lower).
export const config = { maxDuration: 300 };

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const secret = process.env.CRON_SECRET;
  const auth = request.headers.get("authorization") ?? "";
  if (!secret || !safeEqual(auth, `Bearer ${secret}`)) {
    return new Response("Unauthorized", { status: 401 });
  }
  const report = await runScheduled(new Date());
  return Response.json(report);
};
