export const MAX_FORWARD_RAW_BYTES = 9_500_000;

export interface ForwardConfig {
  domain: string;
  forwardFrom: string;
  forwardTo: string;
}

export type PrepareForwardResult =
  | {
      action: "forward";
      raw: string;
      originalFrom: string;
      originalTo: string;
      subject: string;
    }
  | {
      action: "oversized";
      raw: string;
      originalFrom: string;
      originalTo: string;
      subject: string;
    }
  | {
      action: "skip";
      reason: string;
    };

const STRIPPED_HEADERS = new Set([
  "return-path",
  "sender",
  "message-id",
  "dkim-signature",
  "domainkey-signature",
  "received-spf",
  "authentication-results",
  "x-ses-receipt",
  "x-ses-dkim-signature",
  "from",
  "to",
  "reply-to",
  "subject",
]);

function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

function splitHeaderAndBody(rawEmail: string): {
  headerText: string;
  bodyText: string;
  eol: "\r\n" | "\n";
} {
  const crlfIdx = rawEmail.indexOf("\r\n\r\n");
  const lfIdx = rawEmail.indexOf("\n\n");

  if (crlfIdx !== -1 && (lfIdx === -1 || crlfIdx < lfIdx)) {
    return {
      headerText: rawEmail.slice(0, crlfIdx),
      bodyText: rawEmail.slice(crlfIdx + 4),
      eol: "\r\n",
    };
  }
  if (lfIdx !== -1) {
    return {
      headerText: rawEmail.slice(0, lfIdx),
      bodyText: rawEmail.slice(lfIdx + 2),
      eol: "\n",
    };
  }
  return {
    headerText: rawEmail,
    bodyText: "",
    eol: "\r\n",
  };
}

interface HeaderBlock {
  name: string;
  lowerName: string;
  rawLines: string[];
  unfoldedValue: string;
}

function parseHeaders(headerText: string): HeaderBlock[] {
  const lines = headerText.split(/\r?\n/);
  const blocks: HeaderBlock[] = [];
  for (const line of lines) {
    if ((line.startsWith(" ") || line.startsWith("\t")) && blocks.length > 0) {
      const current = blocks[blocks.length - 1]!;
      current.rawLines.push(line);
      current.unfoldedValue = `${current.unfoldedValue} ${line.trim()}`.trim();
      continue;
    }
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const name = line.slice(0, colon).trim();
    const value = line.slice(colon + 1).trim();
    blocks.push({
      name,
      lowerName: name.toLowerCase(),
      rawLines: [line],
      unfoldedValue: value,
    });
  }
  return blocks;
}

function extractDisplayName(fromHeader: string): string {
  const clean = sanitizeHeaderValue(fromHeader);
  if (!clean) return "";
  const angleIdx = clean.indexOf("<");
  if (angleIdx > 0) {
    return clean.slice(0, angleIdx).trim().replace(/^["']|["']$/g, "").replace(/"/g, "'").trim();
  }
  const email = clean.replace(/[<>]/g, "").trim();
  return email.replace(/"/g, "'");
}

function buildOversizedFallback(
  config: ForwardConfig,
  originalFrom: string,
  originalTo: string,
  subject: string,
  byteLength: number,
): string {
  const sizeMb = (byteLength / (1024 * 1024)).toFixed(2);
  const safeFrom = sanitizeHeaderValue(originalFrom) || "(unknown)";
  const safeTo = sanitizeHeaderValue(originalTo) || config.domain;
  const safeSubject = sanitizeHeaderValue(subject) || "(no subject)";
  const prefix = `[${config.domain}]`;
  const finalSubject = safeSubject.startsWith(prefix) ? safeSubject : `${prefix} ${safeSubject}`;

  return [
    `From: "${config.domain} Mail Forwarder" <${config.forwardFrom}>`,
    `To: ${config.forwardTo}`,
    ...(originalFrom ? [`Reply-To: ${safeFrom}`] : []),
    `Subject: ${finalSubject}`,
    `X-Original-From: ${safeFrom}`,
    `X-Original-To: ${safeTo}`,
    `X-TagMyBins-Forwarded: 1`,
    `MIME-Version: 1.0`,
    `Content-Type: text/plain; charset=utf-8`,
    ``,
    `An email sent to ${safeTo} exceeded the forwarding size limit (${sizeMb} MB).`,
    ``,
    `Original From: ${safeFrom}`,
    `Original To: ${safeTo}`,
    `Subject: ${safeSubject}`,
    ``,
    `The full raw message has been stored in the private inbound S3 bucket for 30 days.`,
    ``,
  ].join("\r\n");
}

export function prepareForwardedEmail(
  rawEmail: string,
  config: ForwardConfig,
): PrepareForwardResult {
  const { headerText, bodyText, eol } = splitHeaderAndBody(rawEmail);
  const headers = parseHeaders(headerText);

  const getFirst = (lower: string): string =>
    headers.find((h) => h.lowerName === lower)?.unfoldedValue ?? "";

  const alreadyForwarded = getFirst("x-tagmybins-forwarded");
  const originalFrom = sanitizeHeaderValue(getFirst("from"));
  const originalTo = sanitizeHeaderValue(getFirst("to"));
  const originalReplyTo = sanitizeHeaderValue(getFirst("reply-to"));
  const originalSubject = sanitizeHeaderValue(getFirst("subject"));
  const returnPath = sanitizeHeaderValue(getFirst("return-path"));

  const forwardFromLower = config.forwardFrom.toLowerCase();
  if (alreadyForwarded) {
    return { action: "skip", reason: "loop-header" };
  }
  if (
    originalFrom.toLowerCase().includes(forwardFromLower) ||
    returnPath.toLowerCase().includes(forwardFromLower)
  ) {
    return { action: "skip", reason: "loop-sender" };
  }
  if (
    (returnPath === "<>" || returnPath === "" || originalFrom.toLowerCase().includes("mailer-daemon")) &&
    originalTo.toLowerCase().includes(forwardFromLower)
  ) {
    return { action: "skip", reason: "auto-bounce" };
  }

  const rawBytes = Buffer.byteLength(rawEmail, "utf8");
  if (rawBytes > MAX_FORWARD_RAW_BYTES) {
    return {
      action: "oversized",
      raw: buildOversizedFallback(config, originalFrom, originalTo, originalSubject, rawBytes),
      originalFrom,
      originalTo,
      subject: originalSubject,
    };
  }

  const keptHeaderLines: string[] = [];
  for (const block of headers) {
    if (STRIPPED_HEADERS.has(block.lowerName)) continue;
    keptHeaderLines.push(...block.rawLines);
  }

  const displayName = extractDisplayName(originalFrom);
  const fromLabel = displayName
    ? `${displayName} (via ${config.domain})`
    : `${config.domain} Mail Forwarder`;
  const subjectPrefix = `[${config.domain}]`;
  const finalSubject = originalSubject
    ? originalSubject.startsWith(subjectPrefix)
      ? originalSubject
      : `${subjectPrefix} ${originalSubject}`
    : `${subjectPrefix} (no subject)`;
  const replyToValue = originalReplyTo || originalFrom;

  const newHeaders: string[] = [
    `From: "${fromLabel}" <${config.forwardFrom}>`,
    `To: ${config.forwardTo}`,
    ...(replyToValue ? [`Reply-To: ${replyToValue}`] : []),
    `Subject: ${finalSubject}`,
    `X-Original-From: ${originalFrom || "(unknown)"}`,
    `X-Original-To: ${originalTo || config.domain}`,
    `X-TagMyBins-Forwarded: 1`,
    ...keptHeaderLines,
  ];

  const raw = `${newHeaders.join(eol)}${eol}${eol}${bodyText}`;
  return {
    action: "forward",
    raw,
    originalFrom,
    originalTo,
    subject: finalSubject,
  };
}
