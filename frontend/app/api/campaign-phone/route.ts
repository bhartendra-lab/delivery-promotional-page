import { lookUpCampaignPhone } from "@/lib/campaign-phone";

/**
 * POST /api/campaign-phone — called by the login page when the visitor came by
 * a campaign link. Answers { phone }: the 10 digits that message was sent to,
 * or null. Server to server from here, so the CRM secret never reaches the
 * browser. POST with the id in the cookie, so neither is in a URL and nothing
 * is cached.
 */
export async function POST(request: Request) {
  const phone = await lookUpCampaignPhone(request.headers.get("cookie"), {
    clickUrl: process.env.CRM_CLICK_URL,
    secret: process.env.CRM_CLICK_SECRET,
  });
  return Response.json({ phone }, { headers: { "cache-control": "no-store" } });
}
