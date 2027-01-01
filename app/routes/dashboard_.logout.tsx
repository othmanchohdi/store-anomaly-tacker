import type { ActionFunctionArgs } from "react-router";
import { redirect } from "react-router";
import { clearSessionCookie } from "../lib/client-auth";
import { authenticateClient, isSecureRequest, revokeClientSession } from "../services/client-auth.server";

/** POST /dashboard/logout: ends this browser's session. */
export const loader = () => redirect("/dashboard");

export const action = async ({ request }: ActionFunctionArgs) => {
  const client = await authenticateClient(request, "web");
  if (client) await revokeClientSession(client.shop.id, client.session.id);
  return redirect("/dashboard/signed-out?reason=signed-out", {
    headers: { "Set-Cookie": clearSessionCookie(isSecureRequest(request)) },
  });
};
