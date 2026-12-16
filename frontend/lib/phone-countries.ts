// lib/phone-countries.ts — the countries a WhatsApp number may be entered for.
//
// Only countries that can actually receive our WhatsApp messages AND that our
// backend can store unambiguously are listed:
//
//  - Meta's Cloud API delivers to WhatsApp users anywhere except sanctioned
//    regions (Cuba, Iran, North Korea, Syria, and occupied Ukrainian regions),
//    so none of those appear. China is left out too: WhatsApp is blocked there.
//  - The backend stores a number as digits with its country code and reads a
//    bare 10-digit value as an Indian mobile (see normalizePhoneNumber in the
//    backend's whatsapp.utils.js). A country whose full number (dial code +
//    national number) can be 10 digits or fewer, such as Singapore (+65,
//    8 digits), would be misread after storing, so it is not listed until the
//    stored format changes. lib/phone.test.ts checks every entry for this.
//
// `lengths` are the allowed national (subscriber) lengths for a mobile number,
// without the dial code or a trunk 0. `example` is a placeholder in that
// country's usual grouping.

export type PhoneCountry = {
  /** ISO 3166-1 alpha-2, upper case. */
  iso: string;
  name: string;
  /** Dial code digits, no "+". */
  dial: string;
  flag: string;
  lengths: readonly number[];
  /** When set, a mobile number must start with one of these digits. */
  firstDigits?: string;
  example: string;
};

export const DEFAULT_PHONE_COUNTRY_ISO = "IN";

export const PHONE_COUNTRIES: readonly PhoneCountry[] = [
  { iso: "IN", name: "India", dial: "91", flag: "🇮🇳", lengths: [10], firstDigits: "6789", example: "98765 43210" },
  { iso: "AE", name: "United Arab Emirates", dial: "971", flag: "🇦🇪", lengths: [9], example: "50 123 4567" },
  { iso: "US", name: "United States", dial: "1", flag: "🇺🇸", lengths: [10], example: "201 555 0123" },
  { iso: "GB", name: "United Kingdom", dial: "44", flag: "🇬🇧", lengths: [10], example: "7400 123456" },
  { iso: "CA", name: "Canada", dial: "1", flag: "🇨🇦", lengths: [10], example: "506 234 5678" },
  { iso: "AU", name: "Australia", dial: "61", flag: "🇦🇺", lengths: [9], example: "412 345 678" },
  { iso: "SA", name: "Saudi Arabia", dial: "966", flag: "🇸🇦", lengths: [9], example: "51 234 5678" },
  { iso: "QA", name: "Qatar", dial: "974", flag: "🇶🇦", lengths: [8], example: "3312 3456" },
  { iso: "KW", name: "Kuwait", dial: "965", flag: "🇰🇼", lengths: [8], example: "500 12345" },
  { iso: "OM", name: "Oman", dial: "968", flag: "🇴🇲", lengths: [8], example: "9212 3456" },
  { iso: "BH", name: "Bahrain", dial: "973", flag: "🇧🇭", lengths: [8], example: "3600 1234" },
  { iso: "NP", name: "Nepal", dial: "977", flag: "🇳🇵", lengths: [10], example: "984 1234567" },
  { iso: "BD", name: "Bangladesh", dial: "880", flag: "🇧🇩", lengths: [10], example: "1812 345678" },
  { iso: "LK", name: "Sri Lanka", dial: "94", flag: "🇱🇰", lengths: [9], example: "71 234 5678" },
  { iso: "BT", name: "Bhutan", dial: "975", flag: "🇧🇹", lengths: [8], example: "17 12 34 56" },
  { iso: "PK", name: "Pakistan", dial: "92", flag: "🇵🇰", lengths: [10], example: "301 2345678" },
  { iso: "MY", name: "Malaysia", dial: "60", flag: "🇲🇾", lengths: [9, 10], example: "12 345 6789" },
  { iso: "TH", name: "Thailand", dial: "66", flag: "🇹🇭", lengths: [9], example: "81 234 5678" },
  { iso: "PH", name: "Philippines", dial: "63", flag: "🇵🇭", lengths: [10], example: "905 123 4567" },
  { iso: "ID", name: "Indonesia", dial: "62", flag: "🇮🇩", lengths: [9, 10, 11, 12], example: "812 3456 7890" },
  { iso: "VN", name: "Vietnam", dial: "84", flag: "🇻🇳", lengths: [9], example: "91 234 56 78" },
  { iso: "HK", name: "Hong Kong", dial: "852", flag: "🇭🇰", lengths: [8], example: "5123 4567" },
  { iso: "TW", name: "Taiwan", dial: "886", flag: "🇹🇼", lengths: [9], example: "912 345 678" },
  { iso: "JP", name: "Japan", dial: "81", flag: "🇯🇵", lengths: [10], example: "90 1234 5678" },
  { iso: "KR", name: "South Korea", dial: "82", flag: "🇰🇷", lengths: [9, 10], example: "10 2000 0000" },
  { iso: "DE", name: "Germany", dial: "49", flag: "🇩🇪", lengths: [10, 11], example: "1512 3456789" },
  { iso: "FR", name: "France", dial: "33", flag: "🇫🇷", lengths: [9], example: "6 12 34 56 78" },
  { iso: "NL", name: "Netherlands", dial: "31", flag: "🇳🇱", lengths: [9], example: "6 12345678" },
  { iso: "BE", name: "Belgium", dial: "32", flag: "🇧🇪", lengths: [9], example: "470 12 34 56" },
  { iso: "CH", name: "Switzerland", dial: "41", flag: "🇨🇭", lengths: [9], example: "78 123 45 67" },
  { iso: "IT", name: "Italy", dial: "39", flag: "🇮🇹", lengths: [9, 10], example: "312 345 6789" },
  { iso: "ES", name: "Spain", dial: "34", flag: "🇪🇸", lengths: [9], example: "612 34 56 78" },
  { iso: "PT", name: "Portugal", dial: "351", flag: "🇵🇹", lengths: [9], example: "912 345 678" },
  { iso: "IE", name: "Ireland", dial: "353", flag: "🇮🇪", lengths: [9], example: "85 012 3456" },
  { iso: "AT", name: "Austria", dial: "43", flag: "🇦🇹", lengths: [10, 11], example: "664 1234567" },
  { iso: "PL", name: "Poland", dial: "48", flag: "🇵🇱", lengths: [9], example: "512 345 678" },
  { iso: "IL", name: "Israel", dial: "972", flag: "🇮🇱", lengths: [9], example: "50 234 5678" },
  { iso: "TR", name: "Turkey", dial: "90", flag: "🇹🇷", lengths: [10], example: "501 234 56 78" },
  { iso: "EG", name: "Egypt", dial: "20", flag: "🇪🇬", lengths: [10], example: "100 123 4567" },
  { iso: "ZA", name: "South Africa", dial: "27", flag: "🇿🇦", lengths: [9], example: "71 123 4567" },
  { iso: "KE", name: "Kenya", dial: "254", flag: "🇰🇪", lengths: [9], example: "712 123456" },
  { iso: "TZ", name: "Tanzania", dial: "255", flag: "🇹🇿", lengths: [9], example: "621 234 567" },
  { iso: "UG", name: "Uganda", dial: "256", flag: "🇺🇬", lengths: [9], example: "712 345678" },
  { iso: "NG", name: "Nigeria", dial: "234", flag: "🇳🇬", lengths: [10], example: "802 123 4567" },
  { iso: "MU", name: "Mauritius", dial: "230", flag: "🇲🇺", lengths: [8], example: "5251 2345" },
  { iso: "BR", name: "Brazil", dial: "55", flag: "🇧🇷", lengths: [10, 11], example: "11 96123 4567" },
  { iso: "MX", name: "Mexico", dial: "52", flag: "🇲🇽", lengths: [10], example: "222 123 4567" },
];
