import { reportLoginView } from "@/lib/campaign-login-view";

/**
 * POST /api/campaign-login-view — called by the login page when it opens,
 * signed out, for a visitor who came by a campaign link. Server to server from
 * here, so the CRM secret never reaches the browser. Always 204: the page does
 * not wait for it or read the answer.
 */
export async function POST(request: Request) {
  await reportLoginView(request.headers.get("cookie"), {
    clickUrl: process.env.CRM_CLICK_URL,
    secret: process.env.CRM_CLICK_SECRET,
  });
  return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
}
