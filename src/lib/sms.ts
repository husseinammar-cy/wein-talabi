/** SMS / WhatsApp senders. Pick one with SMS_PROVIDER = none | twilio | http  (see DEPLOY.md). */
export type Sender = { name: string; send(toE164: string, text: string): Promise<void> };

const env = (k: string) => process.env[k] ?? "";
export const toE164 = (phone: string) => (/^07\d{9}$/.test(phone) ? "+964" + phone.slice(1) : phone.startsWith("+") ? phone : "+" + phone);

/** Twilio: SMS by default; set TWILIO_CHANNEL=whatsapp to send via WhatsApp (TWILIO_FROM then is your WhatsApp sender, e.g. +14155238886). */
const twilio: Sender = {
  name: "twilio",
  async send(to, text) {
    const sid = env("TWILIO_ACCOUNT_SID"), tok = env("TWILIO_AUTH_TOKEN"), from = env("TWILIO_FROM");
    if (!sid || !tok || !from) throw new Error("twilio not configured");
    const wa = env("TWILIO_CHANNEL") === "whatsapp", p = (n: string) => (wa ? "whatsapp:" + n : n);
    const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: "POST", headers: { authorization: "Basic " + Buffer.from(`${sid}:${tok}`).toString("base64"), "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ To: p(to), From: p(from), Body: text }),
    });
    if (!r.ok) throw new Error("twilio " + r.status + " " + (await r.text()).slice(0, 150));
  },
};

/** Generic HTTP gateway (most local providers): POST/GET to SMS_HTTP_URL with {to},{text},{from} placeholders in the URL/body template. */
const http: Sender = {
  name: "http",
  async send(to, text) {
    const url = env("SMS_HTTP_URL"); if (!url) throw new Error("SMS_HTTP_URL missing");
    const fill = (s: string, enc: (v: string) => string) => s.replace(/\{to\}/g, enc(to)).replace(/\{text\}/g, enc(text)).replace(/\{from\}/g, enc(env("SMS_HTTP_FROM")));
    const method = (env("SMS_HTTP_METHOD") || "POST").toUpperCase();
    const headers: Record<string, string> = { "content-type": env("SMS_HTTP_CONTENT_TYPE") || "application/json" };
    if (env("SMS_HTTP_AUTH")) headers.authorization = env("SMS_HTTP_AUTH");
    const tpl = env("SMS_HTTP_BODY") || '{"to":"{to}","text":"{text}","from":"{from}"}';
    const isJson = headers["content-type"].includes("json");
    const r = await fetch(fill(url, encodeURIComponent), {
      method, headers, ...(method === "GET" ? {} : { body: fill(tpl, isJson ? (v) => JSON.stringify(v).slice(1, -1) : encodeURIComponent) }),
    });
    if (!r.ok) throw new Error("sms gateway " + r.status);
  },
};

export function getSender(): Sender | null {
  const p = env("SMS_PROVIDER").toLowerCase();
  return p === "twilio" ? twilio : p === "http" ? http : null;
}
