import * as cdk from "aws-cdk-lib";
import { SmartLabelsStack } from "../lib/smart-labels-stack.js";

const app = new cdk.App();

const account = process.env.CDK_DEFAULT_ACCOUNT;
const region = process.env.CDK_DEFAULT_REGION;

const parsedBudget = process.env.MONTHLY_BUDGET_USD
  ? Number.parseFloat(process.env.MONTHLY_BUDGET_USD)
  : undefined;

const stack = new SmartLabelsStack(app, "SmartLabelsStack", {
  // Attach explicit env only when account and region are provided; otherwise synthesize environment-agnostic template
  env: account && region ? { account, region } : undefined,
  appDomain: process.env.APP_DOMAIN?.trim() || undefined,
  hostedZoneId: process.env.HOSTED_ZONE_ID?.trim() || undefined,
  sesFromEmail: process.env.SES_FROM_EMAIL?.trim() || undefined,
  budgetAlertEmail: process.env.BUDGET_ALERT_EMAIL?.trim() || undefined,
  monthlyBudgetUsd:
    parsedBudget !== undefined && Number.isFinite(parsedBudget) && parsedBudget > 0
      ? parsedBudget
      : undefined,
  alarmAlertEmail: process.env.ALARM_ALERT_EMAIL?.trim() || undefined,
  sesReceiptRuleSetName: process.env.SES_RECEIPT_RULE_SET_NAME?.trim() || undefined,
  inboundEmailForwardTo: process.env.INBOUND_EMAIL_FORWARD_TO?.trim() || undefined,
  description:
    "Smart Labels V1 serverless stack (Cognito, Aurora PG Serverless v2, S3, CloudFront, HTTP API, Lambda, Bedrock)",
});

cdk.Tags.of(stack).add("Project", "SmartLabels");
