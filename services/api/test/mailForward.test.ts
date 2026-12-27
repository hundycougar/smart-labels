import { describe, expect, it } from "vitest";
import { MAX_FORWARD_RAW_BYTES, prepareForwardedEmail } from "../src/services/mailForward.js";

const CONFIG = {
  domain: "example.app",
  forwardFrom: "forwarder@example.app",
  forwardTo: "owner@example.org",
};

describe("Inbound email forwarding", () => {
  it("rewrites From/To, strips conflicting DKIM headers, sets Reply-To, and preserves MIME body verbatim", () => {
    const rawEmail = [
      "Return-Path: <bounce@sender.test>",
      "DKIM-Signature: v=1; a=rsa-sha256; d=sender.test;",
      "  s=selector1; bh=abc=;",
      "Message-ID: <orig-123@sender.test>",
      "Authentication-Results: amazonses.com; spf=pass",
      'From: "Alex Buyer" <alex@sender.test>',
      "To: hello@example.app",
      "Subject: Question about QR labels",
      "MIME-Version: 1.0",
      'Content-Type: multipart/alternative; boundary="b123"',
      "",
      "--b123",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "Do you support Avery 5163?",
      "--b123",
      "Content-Type: text/html; charset=utf-8",
      "",
      "<p>Do you support <b>Avery 5163</b>?</p>",
      "--b123--",
    ].join("\r\n");

    const result = prepareForwardedEmail(rawEmail, CONFIG);
    expect(result.action).toBe("forward");
    if (result.action !== "forward") return;

    expect(result.raw).toContain('From: "Alex Buyer (via example.app)" <forwarder@example.app>');
    expect(result.raw).toContain("To: owner@example.org");
    expect(result.raw).toContain('Reply-To: "Alex Buyer" <alex@sender.test>');
    expect(result.raw).toContain("Subject: [example.app] Question about QR labels");
    expect(result.raw).toContain('X-Original-From: "Alex Buyer" <alex@sender.test>');
    expect(result.raw).toContain("X-Original-To: hello@example.app");
    expect(result.raw).toContain("X-TagMyBins-Forwarded: 1");

    // Conflicting headers stripped cleanly (including folded continuation lines)
    expect(result.raw).not.toContain("DKIM-Signature:");
    expect(result.raw).not.toContain("s=selector1");
    expect(result.raw).not.toContain("Return-Path:");
    expect(result.raw).not.toContain("Message-ID:");
    expect(result.raw).not.toContain("Authentication-Results:");

    // Body preserved verbatim
    expect(result.raw).toContain("<p>Do you support <b>Avery 5163</b>?</p>");
  });

  it("preserves explicit Reply-To header from original sender", () => {
    const rawEmail = [
      "From: noreply@partner.test",
      "Reply-To: support@partner.test",
      "To: press@example.app",
      "Subject: [example.app] Already prefixed",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "Hello team.",
    ].join("\n");

    const result = prepareForwardedEmail(rawEmail, CONFIG);
    expect(result.action).toBe("forward");
    if (result.action !== "forward") return;

    expect(result.raw).toContain("Reply-To: support@partner.test");
    expect(result.raw).toContain("Subject: [example.app] Already prefixed");
    expect(result.raw).not.toContain("[example.app] [example.app]");
  });

  it("skips forwarding loops and auto-bounces", () => {
    const loopHeader = [
      "From: someone@sender.test",
      "To: hello@example.app",
      "X-TagMyBins-Forwarded: 1",
      "",
      "Loop",
    ].join("\r\n");
    expect(prepareForwardedEmail(loopHeader, CONFIG)).toEqual({
      action: "skip",
      reason: "loop-header",
    });

    const loopSender = [
      "From: Example Mail <forwarder@example.app>",
      "To: hello@example.app",
      "",
      "Self",
    ].join("\r\n");
    expect(prepareForwardedEmail(loopSender, CONFIG)).toEqual({
      action: "skip",
      reason: "loop-sender",
    });

    const autoBounce = [
      "Return-Path: <>",
      "From: MAILER-DAEMON@amazonses.com",
      "To: forwarder@example.app",
      "",
      "Delivery failed",
    ].join("\r\n");
    expect(prepareForwardedEmail(autoBounce, CONFIG)).toEqual({
      action: "skip",
      reason: "auto-bounce",
    });
  });

  it("generates a plain-text notification for oversized messages", () => {
    const bigBody = "A".repeat(MAX_FORWARD_RAW_BYTES + 100);
    const rawEmail = [
      "From: sender@large.test",
      "To: support@example.app",
      "Subject: Big attachment",
      "",
      bigBody,
    ].join("\r\n");

    const result = prepareForwardedEmail(rawEmail, CONFIG);
    expect(result.action).toBe("oversized");
    if (result.action !== "oversized") return;

    expect(result.raw.length).toBeLessThan(2048);
    expect(result.raw).toContain("exceeded the forwarding size limit");
    expect(result.raw).toContain("sender@large.test");
    expect(result.raw).toContain("support@example.app");
    expect(result.raw).toContain("X-TagMyBins-Forwarded: 1");
  });
});
