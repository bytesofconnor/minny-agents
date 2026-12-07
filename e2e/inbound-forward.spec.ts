import { expect, test } from "@playwright/test";
import {
  decideInbound,
  inboundDropRecord,
  readAuth,
  readFromName,
  readReceivedAuth,
  type InboundMail,
} from "../app/lib/inbound-filter";
import { CONTACT_FROM } from "../app/lib/mail";

const passed = { spf: "pass", dkim: "pass", dmarc: "pass" } as const;

function inquiry(overrides: Partial<InboundMail> = {}): InboundMail {
  return {
    fromAddress: "owner@north-cafe.example",
    fromName: "Jane Doe",
    subject: "After-hours question",
    text: "We want an agent for questions that come in after we close.",
    html: "",
    auth: passed,
    ...overrides,
  };
}

test("a forwarded message uses inbox@, the sender's name, and reply-to", () => {
  const decision = decideInbound(inquiry());
  expect(decision.action).toBe("forward");
  if (decision.action !== "forward") return;

  expect(decision.from).toBe('"Jane Doe via Minny inbox" <inbox@minnyagents.com>');
  expect(decision.from).not.toContain("connor@minnyagents.com");
  expect(decision.from).not.toBe(CONTACT_FROM);
  expect(decision.replyTo).toBe("owner@north-cafe.example");
  expect(decision.subject).toBe("[Minny inbox] After-hours question");
});

test("a normal business inquiry is forwarded when auth is missing or only gray", () => {
  const gray = decideInbound(
    inquiry({
      fromAddress: "sam@river-plumbing.example",
      fromName: "Sam Rivera",
      subject: "Missed calls after 6",
      text: "Can you set up an agent that books a visit when we miss a call?",
      auth: { spf: "pass", dkim: "gray", dmarc: "gray" },
    }),
  );
  expect(gray.action).toBe("forward");

  const unknown = decideInbound(inquiry({ auth: null }));
  expect(unknown.action).toBe("forward");
});

test("a domain-renewal notice with an off-domain payment link is dropped", () => {
  const decision = decideInbound(
    inquiry({
      fromAddress: "billing@domain-notice.example",
      fromName: "Domain Notice",
      subject: "alan adının süresi dolacak",
      text: "Odeme icin asagidaki baglantiya gidin.",
      html: '<p><a href="https://pay.unrelated-example.test/renew">ode</a></p>',
      auth: passed,
    }),
  );
  expect(decision).toEqual({ action: "drop", reason: "bait" });
});

test("the same lure on the sender's own site is forwarded", () => {
  const decision = decideInbound(
    inquiry({
      fromAddress: "billing@registrar.example",
      fromName: "Registrar",
      subject: "domain renewal",
      text: "Review the invoice at https://www.registrar.example/billing",
      auth: passed,
    }),
  );
  expect(decision.action).toBe("forward");
});

test("hard auth failures drop and a lone spf fail does not", () => {
  const base = inquiry({
    fromAddress: "owner@north-cafe.example",
    subject: "Hello",
    text: "A question about bookings.",
  });
  expect(decideInbound({ ...base, auth: { spf: "fail", dkim: "fail", dmarc: "gray" } }).action).toBe(
    "drop",
  );
  expect(decideInbound({ ...base, auth: { spf: "pass", dkim: "pass", dmarc: "fail" } })).toEqual({
    action: "drop",
    reason: "auth-fail",
  });
  expect(decideInbound({ ...base, auth: { spf: "fail", dkim: "pass", dmarc: "pass" } }).action).toBe(
    "forward",
  );
  expect(
    decideInbound({ ...base, auth: { spf: "processing_failed", dkim: "unknown", dmarc: "gray" } }).action,
  ).toBe("forward");
});

test("mail that claims our domain without a dmarc pass is dropped", () => {
  const decision = decideInbound(
    inquiry({
      fromAddress: "security@minnyagents.com",
      fromName: "Minny Agents",
      subject: "Confirm your account",
      text: "Unusual sign-in.",
      auth: { spf: "fail", dkim: "fail", dmarc: "fail" },
    }),
  );
  expect(decision).toEqual({ action: "drop", reason: "domain-spoof" });

  const unsigned = decideInbound(
    inquiry({
      fromAddress: "security@minnyagents.com",
      fromName: "Minny Agents",
      subject: "Confirm your account",
      text: "Unusual sign-in.",
      auth: null,
    }),
  );
  expect(unsigned).toEqual({ action: "drop", reason: "domain-spoof" });

  const real = decideInbound(
    inquiry({
      fromAddress: "connor@minnyagents.com",
      fromName: "Connor Barrett",
      subject: "Note",
      text: "Checking the inbox.",
      auth: passed,
    }),
  );
  expect(real.action).toBe("forward");
  if (real.action !== "forward") return;
  expect(real.from).toBe('"Connor Barrett via Minny inbox" <inbox@minnyagents.com>');
  expect(real.replyTo).toBe("connor@minnyagents.com");
});

test("the display name comes from the From header and cannot break the envelope", () => {
  expect(readFromName({ from: "Jane Doe <owner@north-cafe.example>" })).toBe("Jane Doe");
  expect(readFromName({ From: '"Jane Doe" <owner@north-cafe.example>' })).toBe("Jane Doe");
  expect(readFromName({ from: "owner@north-cafe.example" })).toBe("");

  const decision = decideInbound(
    inquiry({ fromName: 'Jane\r\nDoe" <injected@other.example>' }),
  );
  expect(decision.action).toBe("forward");
  if (decision.action !== "forward") return;
  expect(decision.from).not.toMatch(/[\r\n]/);
  expect(decision.from).not.toContain("injected@other.example");
  expect(decision.from).toContain("inbox@minnyagents.com");
});

test("auth parsing keeps only spf, dkim, and dmarc", () => {
  expect(readAuth({ spf: "pass", dkim: "gray", dmarc: "gray" })).toEqual({
    spf: "pass",
    dkim: "gray",
    dmarc: "gray",
  });
  expect(readAuth({ spam: "reject", spf: "fail" })).toBeNull();
  expect(readAuth(null)).toBeNull();
  expect(
    readReceivedAuth({
      authentication: { spf: "fail", dkim: "fail", dmarc: "fail" },
    }),
  ).toEqual({ spf: "fail", dkim: "fail", dmarc: "fail" });
  expect(readReceivedAuth({})).toBeNull();
});

test("a drop record keeps an id and omits the body", () => {
  const mail = inquiry({
    text: "body token ALPHA-BODY",
    html: "<p>html token BETA-BODY</p>",
  });
  const record = inboundDropRecord("email-1", mail, "bait");
  expect(record).toEqual({
    emailId: "email-1",
    reason: "bait",
    from: "owner@north-cafe.example",
    subject: "After-hours question",
  });
  expect(JSON.stringify(record)).not.toContain("ALPHA-BODY");
  expect(JSON.stringify(record)).not.toContain("BETA-BODY");
});
