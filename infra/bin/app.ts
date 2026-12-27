import * as cdk from "aws-cdk-lib";
import { SmartLabelsStack } from "../lib/smart-labels-stack.js";

const app = new cdk.App();

const account = process.env.CDK_DEFAULT_ACCOUNT;
const region = process.env.CDK_DEFAULT_REGION;

const stack = new SmartLabelsStack(app, "SmartLabelsStack", {
  // Attach explicit env only when account and region are provided; otherwise synthesize environment-agnostic template
  env: account && region ? { account, region } : undefined,
  description: "Smart Labels V1 serverless stack (Cognito, Aurora PG Serverless v2, S3, CloudFront, HTTP API, Lambda, Bedrock)",
});

cdk.Tags.of(stack).add("Project", "SmartLabels");
