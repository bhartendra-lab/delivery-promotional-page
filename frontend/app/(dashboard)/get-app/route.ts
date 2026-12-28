import { NextResponse, type NextRequest } from "next/server";
import { studioAppStoreUrl } from "@/lib/studio-device";

/**
 * GET /get-app — where the QR code in the upload dialog leads
 * (public/studio-app-qr.svg): an iPhone or iPad to the App Store, everything
 * else to Google Play. One address, so the printed code never changes.
 */
export function GET(request: NextRequest) {
  const ua = request.headers.get("user-agent") ?? "";
  const store = /iPhone|iPad|iPod|Macintosh/i.test(ua) ? "ios" : "android";
  const response = NextResponse.redirect(studioAppStoreUrl(store), 302);
  response.headers.set("Cache-Control", "no-store");
  return response;
}
