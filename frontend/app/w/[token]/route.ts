import { answerCampaignTap } from "@/lib/campaign-link";

/**
 * GET /w/<recipient id> — the campaign tracking link that lands on sign-in
 * (button link https://deliver.vyavasth.in/w/{{1}}, filled per studio by the
 * CRM). Its twin on the website, vyavasth.in/w/{{1}}, lands on the home page.
 * Everything after the tap is the same for both: the number filled in at
 * sign-in, the sign up reported to the CRM, the campaign funnel.
 */
export async function GET(request: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  return answerCampaignTap(token, request.headers.get("host") ?? new URL(request.url).host, {
    clickUrl: process.env.CRM_CLICK_URL,
    secret: process.env.CRM_CLICK_SECRET,
  });
}
