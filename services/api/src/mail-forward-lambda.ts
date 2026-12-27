import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { SendEmailCommand, SESv2Client } from "@aws-sdk/client-sesv2";
import type { SESEvent } from "aws-lambda";
import { prepareForwardedEmail } from "./services/mailForward.js";

const region = process.env.AWS_REGION ?? "us-east-1";

// Initialize AWS SDK v3 clients outside the handler for container reuse
const s3Client = new S3Client({
  region,
  maxAttempts: 5,
  retryMode: "adaptive",
});

const sesClient = new SESv2Client({
  region,
  maxAttempts: 5,
  retryMode: "adaptive",
});

export const handler = async (event: SESEvent): Promise<{ processed: number; skipped: number }> => {
  const bucket = process.env.INBOUND_MAIL_BUCKET;
  const prefix = process.env.INBOUND_MAIL_PREFIX ?? "inbound/";
  const domain = process.env.APP_DOMAIN;
  const forwardFrom = process.env.FORWARD_FROM_EMAIL;
  const forwardTo = process.env.FORWARD_TO_EMAIL;

  if (!bucket || !domain || !forwardFrom || !forwardTo) {
    throw new Error("Missing required mail forwarding environment variables.");
  }

  let processed = 0;
  let skipped = 0;

  for (const record of event.Records ?? []) {
    const messageId = record.ses?.mail?.messageId;
    if (!messageId) {
      skipped += 1;
      continue;
    }

    const key = `${prefix}${messageId}`;
    const obj = await s3Client.send(
      new GetObjectCommand({
        Bucket: bucket,
        Key: key,
      }),
    );

    const rawBytes = obj.Body ? await obj.Body.transformToByteArray() : new Uint8Array();
    const rawEmail = new TextDecoder("utf-8").decode(rawBytes);

    const prepared = prepareForwardedEmail(rawEmail, {
      domain,
      forwardFrom,
      forwardTo,
    });

    if (prepared.action === "skip") {
      console.log(
        JSON.stringify({
          messageId,
          action: "skip",
          reason: prepared.reason,
          bytes: rawBytes.byteLength,
        }),
      );
      skipped += 1;
      continue;
    }

    await sesClient.send(
      new SendEmailCommand({
        FromEmailAddress: forwardFrom,
        Destination: {
          ToAddresses: [forwardTo],
        },
        Content: {
          Raw: {
            Data: new TextEncoder().encode(prepared.raw),
          },
        },
      }),
    );

    console.log(
      JSON.stringify({
        messageId,
        action: prepared.action,
        bytes: rawBytes.byteLength,
      }),
    );
    processed += 1;
  }

  return { processed, skipped };
};
