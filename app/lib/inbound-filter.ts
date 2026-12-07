import { CONTACT_FROM } from "./mail";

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

export function readFromName(_headers: Record<string, string> | null | undefined) {
  return "";
}

export function readAuth(_value: unknown): InboundAuth | null {
  return null;
}

export function inboundDropRecord(emailId: string, mail: InboundMail, reason: DropReason) {
  return {
    emailId,
    reason,
    from: mail.fromAddress,
    subject: mail.subject.slice(0, 120),
    text: mail.text,
    html: mail.html,
  };
}

export function decideInbound(mail: InboundMail): InboundDecision {
  return {
    action: "forward",
    from: CONTACT_FROM,
    replyTo: mail.fromAddress,
    subject: mail.subject,
  };
}
