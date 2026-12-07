import { INBOX_ADDRESS } from "./mail";

export type AuthVerdict = "pass" | "fail" | "gray" | "processing_failed" | "unknown";

export type InboundAuth = {
  spf: AuthVerdict;
  dkim: AuthVerdict;
  dmarc: AuthVerdict;
};

export type InboundMail = {
  fromAddress: string;
  fromName: string;
  subject: string;
  text: string;
  html: string;
  auth: InboundAuth | null;
};

export type DropReason = "auth-fail" | "domain-spoof" | "bait";

export type InboundDecision =
  | { action: "forward"; from: string; replyTo: string; subject: string }
  | { action: "drop"; reason: DropReason };

const VERDICTS = ["pass", "fail", "gray", "processing_failed", "unknown"] as const;
const SUBJECT_PREFIX = "[Minny inbox]";
const OUR_DOMAIN = domainOf(INBOX_ADDRESS);

const LURES = [
  "domain renewal",
  "renew your domain",
  "domain expir",
  "payment failed",
  "payment failure",
  "account suspended",
  "account has been suspended",
  "subscription expired",
  "subscription has expired",
  "alan adının",
  "alan adinin",
  "süresi dolacak",
  "suresi dolacak",
];

export function decideInbound(mail: InboundMail): InboundDecision {
  if (claimsOurDomain(mail.fromAddress) && mail.auth?.dmarc !== "pass") {
    return { action: "drop", reason: "domain-spoof" };
  }
  if (mail.auth && authFailed(mail.auth)) {
    return { action: "drop", reason: "auth-fail" };
  }
  if (hasLure(mail) && hasUnrelatedLink(mail)) {
    return { action: "drop", reason: "bait" };
  }
  return forward(mail);
}

export function readFromName(headers: Record<string, string> | null | undefined) {
  if (!headers) return "";
  let raw = "";
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === "from") raw = String(value).trim();
  }
  const quoted = raw.match(/^"([^"]*)"\s*</);
  if (quoted?.[1]) return quoted[1].trim();
  const named = raw.match(/^([^<]+)</);
  const name = named?.[1]?.trim() ?? "";
  return name.replace(/^"|"$/g, "");
}

export function readAuth(value: unknown): InboundAuth | null {
  if (!isRecord(value)) return null;
  const { spf, dkim, dmarc } = value;
  if (!isVerdict(spf) || !isVerdict(dkim) || !isVerdict(dmarc)) return null;
  return { spf, dkim, dmarc };
}

export function readReceivedAuth(email: object): InboundAuth | null {
  if (!("authentication" in email)) return null;
  return readAuth(email.authentication);
}

export function inboundDropRecord(emailId: string, mail: InboundMail, reason: DropReason) {
  return {
    emailId,
    reason,
    from: mail.fromAddress,
    subject: mail.subject.slice(0, 120),
  };
}

function forward(mail: InboundMail): InboundDecision {
  const label = (cleanLabel(mail.fromName) || mail.fromAddress || "sender").slice(0, 80);
  const subject = mail.subject.trim() || "(no subject)";
  const prefixed = subject.toLowerCase().startsWith(SUBJECT_PREFIX.toLowerCase())
    ? subject
    : `${SUBJECT_PREFIX} ${subject}`;
  return {
    action: "forward",
    from: `"${label} via Minny inbox" <${INBOX_ADDRESS}>`,
    replyTo: mail.fromAddress,
    subject: prefixed,
  };
}

function authFailed(auth: InboundAuth) {
  if (auth.dmarc === "fail") return true;
  return auth.spf === "fail" && auth.dkim === "fail";
}

function claimsOurDomain(address: string) {
  const domain = domainOf(address);
  return domain === OUR_DOMAIN || domain.endsWith(`.${OUR_DOMAIN}`);
}

function hasLure(mail: InboundMail) {
  const content = `${mail.subject}\n${mail.text}\n${mail.html}`.toLowerCase();
  return LURES.some((lure) => content.includes(lure));
}

function hasUnrelatedLink(mail: InboundMail) {
  const sender = domainOf(mail.fromAddress);
  const links = `${mail.text}\n${mail.html}`.match(/https?:\/\/[^\s<>"')\]]+/gi) ?? [];
  return links.some((link) => !sameSite(hostOf(link), sender));
}

function sameSite(host: string, senderDomain: string) {
  if (!host || !senderDomain) return false;
  return host === senderDomain || host.endsWith(`.${senderDomain}`) || senderDomain.endsWith(`.${host}`);
}

function hostOf(link: string) {
  const trimmed = link.replace(/[.,;:]+$/, "");
  try {
    return new URL(trimmed).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

function domainOf(address: string) {
  const at = address.lastIndexOf("@");
  if (at < 0 || at === address.length - 1) return "";
  return address.slice(at + 1).trim().toLowerCase();
}

function cleanLabel(name: string) {
  let out = "";
  for (const char of name.split("<")[0] ?? "") {
    const code = char.codePointAt(0) ?? 0;
    out += code < 32 || char === '"' || char === "\\" ? " " : char;
  }
  return out.replace(/\s+/g, " ").trim();
}

function isVerdict(value: unknown): value is AuthVerdict {
  return VERDICTS.some((verdict) => verdict === value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
