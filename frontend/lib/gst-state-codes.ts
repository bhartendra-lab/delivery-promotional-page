/**
 * Official CBIC 2-digit GST state/UT codes — mirrors
 * backend/src/utils/gst-state-codes.utils.js exactly. Kept as a small static
 * list rather than an API round-trip since it essentially never changes.
 */
export const GST_STATE_CODES: { code: string; name: string }[] = [
  { code: "01", name: "Jammu and Kashmir" },
  { code: "02", name: "Himachal Pradesh" },
  { code: "03", name: "Punjab" },
  { code: "04", name: "Chandigarh" },
  { code: "05", name: "Uttarakhand" },
  { code: "06", name: "Haryana" },
  { code: "07", name: "Delhi" },
  { code: "08", name: "Rajasthan" },
  { code: "09", name: "Uttar Pradesh" },
  { code: "10", name: "Bihar" },
  { code: "11", name: "Sikkim" },
  { code: "12", name: "Arunachal Pradesh" },
  { code: "13", name: "Nagaland" },
  { code: "14", name: "Manipur" },
  { code: "15", name: "Mizoram" },
  { code: "16", name: "Tripura" },
  { code: "17", name: "Meghalaya" },
  { code: "18", name: "Assam" },
  { code: "19", name: "West Bengal" },
  { code: "20", name: "Jharkhand" },
  { code: "21", name: "Odisha" },
  { code: "22", name: "Chhattisgarh" },
  { code: "23", name: "Madhya Pradesh" },
  { code: "24", name: "Gujarat" },
  { code: "26", name: "Dadra and Nagar Haveli and Daman and Diu" },
  { code: "27", name: "Maharashtra" },
  { code: "29", name: "Karnataka" },
  { code: "30", name: "Goa" },
  { code: "31", name: "Lakshadweep" },
  { code: "32", name: "Kerala" },
  { code: "33", name: "Tamil Nadu" },
  { code: "34", name: "Puducherry" },
  { code: "35", name: "Andaman and Nicobar Islands" },
  { code: "36", name: "Telangana" },
  { code: "37", name: "Andhra Pradesh" },
  { code: "38", name: "Ladakh" },
  { code: "97", name: "Other Territory" },
  { code: "99", name: "Centre Jurisdiction" },
];

/**
 * Best-effort match of a Google Places `administrative_area_level_1.long_name`
 * against the GST state list, for pre-selecting (never silently committing)
 * the state dropdown from a freshly-searched address.
 */
/**
 * The states a Studio picks from: A to Z, without the two GST codes that are
 * not places (97 Other Territory, 99 Centre Jurisdiction). `current` keeps a
 * value already saved as one of those, so the field does not go blank.
 */
export function gstStateOptions(current?: string | null): { code: string; name: string }[] {
  return GST_STATE_CODES.filter((s) => (s.code !== "97" && s.code !== "99") || s.code === current).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
}

export function findGstStateByName(name: string | undefined): { code: string; name: string } | null {
  if (!name) return null;
  const normalized = name.trim().toLowerCase();
  return GST_STATE_CODES.find((s) => s.name.toLowerCase() === normalized) ?? null;
}

/**
 * Best-effort match of a GST state/UT name appearing anywhere inside a free-text
 * address (e.g. the studio's saved address), for pre-filling — never silently
 * committing — the state dropdown from "Same as Studio details".
 */
export function findGstStateInAddress(address: string | undefined | null): { code: string; name: string } | null {
  if (!address) return null;
  const normalized = address.toLowerCase();
  return GST_STATE_CODES.find((s) => normalized.includes(s.name.toLowerCase())) ?? null;
}

/** Same pattern the API checks (backend gst-state-codes.utils.js GSTIN_REGEX). */
export const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** The state a GSTIN was issued in: its first two digits are the GST state code. Null for an invalid GSTIN. */
export function stateOfGstin(gstin: string | null | undefined): { code: string; name: string } | null {
  const value = (gstin ?? "").trim().toUpperCase();
  if (!GSTIN_REGEX.test(value)) return null;
  return GST_STATE_CODES.find((s) => s.code === value.slice(0, 2)) ?? null;
}
