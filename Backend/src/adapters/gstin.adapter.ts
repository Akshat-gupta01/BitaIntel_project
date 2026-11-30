/**
 * ─── GSTIN Adapter (BITAINTEL Verification Engine) ─────────────────────────────
 * 1. Validates 15-digit GSTIN format and Mod-36 checksum.
 * 2. Extracts State Code and 10-digit PAN from GSTIN.
 * 3. Fetches live CAPTCHA & taxpayer details from official GSTN portal
 *    (human-in-the-loop captcha solved by Admin in dashboard).
 */
import https from "node:https";

export const GST_STATE_CODES: Record<string, string> = {
  "01": "Jammu & Kashmir",
  "02": "Himachal Pradesh",
  "03": "Punjab",
  "04": "Chandigarh",
  "05": "Uttarakhand",
  "06": "Haryana",
  "07": "Delhi",
  "08": "Rajasthan",
  "09": "Uttar Pradesh",
  "10": "Bihar",
  "11": "Sikkim",
  "18": "Assam",
  "19": "West Bengal",
  "20": "Jharkhand",
  "21": "Odisha",
  "22": "Chhattisgarh",
  "23": "Madhya Pradesh",
  "24": "Gujarat",
  "27": "Maharashtra",
  "29": "Karnataka",
  "30": "Goa",
  "32": "Kerala",
  "33": "Tamil Nadu",
  "36": "Telangana",
  "37": "Andhra Pradesh",
};

const GST_CONSTANTS = {
  GST_REGEX: /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}[Z1-9A-J]{1}[0-9A-Z]{1}$/,
  CAPTCHA_REGEX: /^[0-9]{6}$/,
  GST_DETAILS_URL: "https://services.gst.gov.in/services/api/search/taxpayerDetails",
  GST_CAPTCHA_URL: "https://services.gst.gov.in/services/captcha?rnd=",
  INVALID_GST_CODE: "SWEB_9035",
  INVALID_CAPTCHA_CODE: "SWEB_9000",
  CAPTCHA_COOKIE_STRING: "CaptchaCookie",
  REQUEST_TIMEOUT_MS: 20000,
};

const GST_GET_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
  Referer: "https://services.gst.gov.in/services/searchtp",
};

const GST_POST_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
  "Accept-Language": "en-US,en;q=0.9",
  Origin: "https://services.gst.gov.in",
  Referer: "https://services.gst.gov.in/services/searchtp",
};

interface HttpBufferResponse {
  statusCode: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

function httpsRequestBuffer(options: {
  url: string;
  method: "GET" | "POST";
  headers: Record<string, string>;
  body?: string;
  timeoutMs?: number;
}): Promise<HttpBufferResponse> {
  const timeoutMs = options.timeoutMs ?? GST_CONSTANTS.REQUEST_TIMEOUT_MS;
  return new Promise((resolve, reject) => {
    const req = https.request(
      options.url,
      {
        method: options.method,
        headers: options.headers,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            statusCode: res.statusCode || 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        });
      }
    );

    req.on("timeout", () => {
      req.destroy(new Error(`ETIMEDOUT: Request timed out after ${timeoutMs}ms`));
    });

    req.on("error", (err: NodeJS.ErrnoException) => {
      const codePrefix = err.code && !err.message.startsWith(err.code) ? `${err.code}: ` : "";
      reject(new Error(`${codePrefix}${err.message}`));
    });

    if (options.body) {
      req.write(options.body);
    }
    req.end();
  });
}

export class GstinAdapterError extends Error {
  public readonly statusCode: number;
  public readonly details?: unknown;

  constructor(message: string, statusCode = 400, details?: unknown) {
    super(message);
    this.name = "GstinAdapterError";
    this.statusCode = statusCode;
    this.details = details;
  }
}

export interface GstCaptchaResult {
  captcha_image: string;
  captcha_cookie: string;
  cookies: string;
}

export interface LiveGstFetchInput {
  gst_number?: string;
  gstin?: string;
  captcha: string;
  captcha_cookie?: string;
  cookies?: string;
}

export interface LiveGstTaxpayerResult {
  gstin: string;
  pan: string;
  stateCode: string;
  stateName: string;
  status: string;
  legalName: string;
  tradeName: string | null;
  businessNature: string[];
  address: string | null;
  companyType: string | null;
  registrationDate: string | null;
  lastSyncedAt: string;
}

function parseSetCookies(cookieHeaders: string[] = []): {
  captchaCookie: string;
  cookieHeader: string;
} {
  const pairs: string[] = [];
  let captchaCookie = "";

  for (const rawHeader of cookieHeaders) {
    const firstPart = String(rawHeader).split(";")[0].trim();
    const eqIdx = firstPart.indexOf("=");
    if (eqIdx <= 0) continue;

    const key = firstPart.slice(0, eqIdx).trim();
    const value = firstPart.slice(eqIdx + 1).trim();
    pairs.push(`${key}=${value}`);

    if (
      key.toLowerCase() === GST_CONSTANTS.CAPTCHA_COOKIE_STRING.toLowerCase() &&
      !captchaCookie
    ) {
      captchaCookie = value;
    }
  }

  return {
    captchaCookie,
    cookieHeader: pairs.join("; "),
  };
}

export class GstinAdapter {
  public static validateFormat(gstin: string): boolean {
    if (!gstin || typeof gstin !== "string") {
      return false;
    }
    const cleanGstin = gstin.trim().toUpperCase();
    return GST_CONSTANTS.GST_REGEX.test(cleanGstin);
  }

  public static validateChecksum(gstin: string): boolean {
    if (!this.validateFormat(gstin)) return false;

    const normalized = gstin.trim().toUpperCase();
    const gstSubstring = normalized.substring(0, 14);
    const cpChars = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    const mod = cpChars.length;
    let factor = 2;
    let sum = 0;

    for (let i = gstSubstring.length - 1; i >= 0; i--) {
      const codePoint = cpChars.indexOf(gstSubstring[i]);
      if (codePoint === -1) return false;

      let digit = factor * codePoint;
      factor = factor === 2 ? 1 : 2;
      digit = Math.floor(digit / mod) + (digit % mod);
      sum += digit;
    }

    const checkCodePoint = (mod - (sum % mod)) % mod;
    return gstSubstring + cpChars[checkCodePoint] === normalized;
  }

  public static extractDetails(gstin: string) {
    const cleanGstin = gstin.trim().toUpperCase();
    const stateCode = cleanGstin.substring(0, 2);
    const pan = cleanGstin.substring(2, 12);
    const stateName = GST_STATE_CODES[stateCode] || "Other / Unknown State";

    return {
      stateCode,
      stateName,
      pan,
    };
  }

  public static async getCaptcha(): Promise<GstCaptchaResult> {
    const url = `${GST_CONSTANTS.GST_CAPTCHA_URL}${Math.random()}`;
    let res: HttpBufferResponse;

    try {
      res = await httpsRequestBuffer({
        url,
        method: "GET",
        headers: GST_GET_HEADERS,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Network error reaching GST portal";
      console.error("[GSTIN CAPTCHA NETWORK ERROR]:", msg);
      throw new GstinAdapterError(`Failed to fetch GST captcha: ${msg}`, 502);
    }

    if (res.statusCode < 200 || res.statusCode >= 300) {
      const preview = res.body.toString("utf8").slice(0, 200);
      console.error("[GSTIN CAPTCHA HTTP ERROR]:", res.statusCode, preview);
      throw new GstinAdapterError(
        `GST portal captcha request failed (${res.statusCode})`,
        res.statusCode === 403 || res.statusCode === 429 ? 502 : res.statusCode,
        preview
      );
    }

    const base64Image = res.body.toString("base64");
    const setCookieHeader = res.headers["set-cookie"];
    const rawCookies = Array.isArray(setCookieHeader)
      ? setCookieHeader
      : setCookieHeader
      ? [setCookieHeader]
      : [];

    const { captchaCookie, cookieHeader } = parseSetCookies(rawCookies);
    if (!captchaCookie) {
      console.error("[GSTIN CAPTCHA COOKIE MISSING]:", rawCookies);
      throw new GstinAdapterError(
        "CaptchaCookie missing from GST portal response",
        502,
        { receivedCookies: rawCookies.length }
      );
    }

    return {
      captcha_image: base64Image,
      captcha_cookie: captchaCookie,
      cookies: cookieHeader,
    };
  }

  public static async fetchTaxpayerDetails(
    input: LiveGstFetchInput
  ): Promise<LiveGstTaxpayerResult> {
    const gstNumber = String(input.gst_number || input.gstin || "").trim().toUpperCase();
    const captcha = String(input.captcha || "").trim();
    const captchaCookie = String(input.captcha_cookie || "").trim();
    const cookies = String(input.cookies || "").trim();

    if (!gstNumber || !this.validateFormat(gstNumber)) {
      throw new GstinAdapterError(`Invalid GST Number format (${gstNumber || "empty"})`, 400);
    }
    if (!this.validateChecksum(gstNumber)) {
      throw new GstinAdapterError(
        `Invalid GST checksum for ${gstNumber} (check digit mismatch — verify GSTIN is real/correct)`,
        400
      );
    }
    if (!captcha || !GST_CONSTANTS.CAPTCHA_REGEX.test(captcha)) {
      throw new GstinAdapterError("Invalid Captcha (must be 6 digits)", 400);
    }
    if (!captchaCookie && !cookies) {
      throw new GstinAdapterError("Captcha cookie missing", 400);
    }

    const outboundCookie = cookies
      ? cookies
      : captchaCookie.includes("=")
      ? captchaCookie
      : `${GST_CONSTANTS.CAPTCHA_COOKIE_STRING}=${captchaCookie}`;

    const payloadBody = JSON.stringify({
      gstin: gstNumber,
      captcha,
    });

    let res: HttpBufferResponse;
    try {
      res = await httpsRequestBuffer({
        url: GST_CONSTANTS.GST_DETAILS_URL,
        method: "POST",
        headers: {
          ...GST_POST_HEADERS,
          "Content-Type": "application/json;charset=UTF-8",
          "Content-Length": String(Buffer.byteLength(payloadBody)),
          Cookie: outboundCookie,
        },
        body: payloadBody,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Network error reaching GST portal";
      console.error("[GSTIN LOOKUP NETWORK ERROR]:", msg);
      throw new GstinAdapterError(`GST portal request failed: ${msg}`, 502);
    }

    const rawText = res.body.toString("utf8");
    let data: Record<string, unknown> | null = null;
    try {
      data = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : null;
    } catch {
      data = null;
    }

    if (res.statusCode < 200 || res.statusCode >= 300) {
      console.error("[GSTIN LOOKUP HTTP ERROR]:", res.statusCode, rawText.slice(0, 200));
      throw new GstinAdapterError(
        `GST portal returned HTTP ${res.statusCode}`,
        res.statusCode === 403 || res.statusCode === 429 ? 502 : res.statusCode,
        data || rawText.slice(0, 300)
      );
    }

    if (!data || typeof data !== "object" || Array.isArray(data)) {
      console.error("[GSTIN LOOKUP NON-JSON]:", rawText.slice(0, 200));
      throw new GstinAdapterError(
        "GST portal returned an invalid or blocked HTML response",
        502
      );
    }

    const errorCode = typeof data.errorCode === "string" ? data.errorCode : "";
    const message = typeof data.message === "string" ? data.message : "";

    if (errorCode === GST_CONSTANTS.INVALID_GST_CODE) {
      console.warn("[GSTIN PORTAL REJECTED GSTIN]:", gstNumber, data);
      throw new GstinAdapterError(`GSTN Portal: Invalid/Unregistered GST Number (${gstNumber})`, 400, data);
    }
    if (errorCode === GST_CONSTANTS.INVALID_CAPTCHA_CODE) {
      console.warn("[GSTIN PORTAL INVALID CAPTCHA]:", gstNumber, data);
      throw new GstinAdapterError("GSTN Portal: Invalid or expired Captcha — please refresh and retry", 400, data);
    }
    if (errorCode || (message && !data.lgnm)) {
      console.warn("[GSTIN PORTAL ERROR]:", gstNumber, data);
      throw new GstinAdapterError(
        message || `GST portal error (${errorCode || "UNKNOWN"})`,
        400,
        data
      );
    }
    if (!data.lgnm && !data.sts) {
      throw new GstinAdapterError("Empty taxpayer details received from GST portal", 502, data);
    }

    const { stateCode, stateName, pan } = this.extractDetails(gstNumber);
    const pradr = data.pradr && typeof data.pradr === "object"
      ? (data.pradr as Record<string, unknown>)
      : null;

    return {
      gstin: gstNumber,
      pan,
      stateCode,
      stateName,
      status: String(data.sts || "Unknown"),
      legalName: String(data.lgnm || ""),
      tradeName: typeof data.tradeNam === "string" && data.tradeNam.trim() ? data.tradeNam.trim() : null,
      businessNature: Array.isArray(data.nba) ? data.nba.map((item) => String(item)) : [],
      address: typeof pradr?.adr === "string" ? pradr.adr : null,
      companyType: typeof data.ctb === "string" ? data.ctb : null,
      registrationDate: typeof data.rgdt === "string" ? data.rgdt : null,
      lastSyncedAt: new Date().toISOString(),
    };
  }
}

export default GstinAdapter;

