import type { LoaderFunctionArgs } from "react-router";
import { redirect } from "react-router";
import { SESSION_TTL_MS, labelFromUserAgent, sessionCookie } from "../lib/client-auth";
import { isSecureRequest, redeemAccessCode } from "../services/client-auth.server";

/**
 * GET /dashboard/auth?code=...  The one-time link from "Dashboard and phone" in
 * the embedded app. Sets the session cookie, then redirects so the code leaves
 * the address bar.
 */
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const code = new URL(request.url).searchParams.get("code");
  const noReferrer = { "Referrer-Policy": "no-referrer", "Cache-Control": "no-store" };
  if (!code || code.length > 100) {
    return redirect("/dashboard/signed-out?reason=link", { headers: noReferrer });
  }
  const result = await redeemAccessCode("web", code, {
    label: labelFromUserAgent(request.headers.get("user-agent")),
    platform: "web",
  });
  if (!result) return redirect("/dashboard/signed-out?reason=link", { headers: noReferrer });
  return redirect("/dashboard", {
    headers: {
      ...noReferrer,
      "Set-Cookie": sessionCookie(result.token, SESSION_TTL_MS.web, isSecureRequest(request)),
    },
  });
};
