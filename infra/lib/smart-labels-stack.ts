import path from "node:path";
import { fileURLToPath } from "node:url";
import * as cdk from "aws-cdk-lib";
import * as acm from "aws-cdk-lib/aws-certificatemanager";
import * as apigwv2 from "aws-cdk-lib/aws-apigatewayv2";
import * as apigwv2Authorizers from "aws-cdk-lib/aws-apigatewayv2-authorizers";
import * as apigwv2Integrations from "aws-cdk-lib/aws-apigatewayv2-integrations";
import * as budgets from "aws-cdk-lib/aws-budgets";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import * as cloudwatchActions from "aws-cdk-lib/aws-cloudwatch-actions";
import * as cognito from "aws-cdk-lib/aws-cognito";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as lambdaNodejs from "aws-cdk-lib/aws-lambda-nodejs";
import * as rds from "aws-cdk-lib/aws-rds";
import * as route53 from "aws-cdk-lib/aws-route53";
import * as targets from "aws-cdk-lib/aws-route53-targets";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as ses from "aws-cdk-lib/aws-ses";
import * as sesActions from "aws-cdk-lib/aws-ses-actions";
import * as sns from "aws-cdk-lib/aws-sns";
import * as snsSubscriptions from "aws-cdk-lib/aws-sns-subscriptions";
import type { Construct } from "constructs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface SmartLabelsStackProps extends cdk.StackProps {
  /** Override for dev/prod domain. Defaults to the CloudFront domain if unset. */
  appDomain?: string;
  /** Route 53 Hosted Zone ID for appDomain (required to issue ACM cert, DNS records, and SES identity). */
  hostedZoneId?: string;
  /** Verified SES sender email (e.g., noreply@example.com) to wire Cognito email delivery once SES production access is approved. */
  sesFromEmail?: string;
  /** Email address to receive AWS Budgets cost alerts. */
  budgetAlertEmail?: string;
  /** Monthly USD budget threshold for AWS Budgets alerts (defaults to 50). */
  monthlyBudgetUsd?: number;
  /** Email address to receive CloudWatch operational alarm notifications. */
  alarmAlertEmail?: string;
  /** Existing active SES ReceiptRuleSet name to attach catch-all inbound mail forwarding rule without replacing existing rules. */
  sesReceiptRuleSetName?: string;
  /** Verified destination email address to receive catch-all forwarded emails for appDomain. */
  inboundEmailForwardTo?: string;
}

export class SmartLabelsStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: SmartLabelsStackProps) {
    super(scope, id, props);

    const visionModelProfile =
      process.env.BEDROCK_VISION_MODEL_ID?.trim() || "us.amazon.nova-pro-v1:0";
    const embedModelId = "amazon.titan-embed-text-v2:0";
    const hasCustomDomain = Boolean(props?.appDomain && props?.hostedZoneId);

    const hostedZone =
      props?.appDomain && props?.hostedZoneId
        ? route53.HostedZone.fromHostedZoneAttributes(this, "AppHostedZone", {
            hostedZoneId: props.hostedZoneId,
            zoneName: props.appDomain,
          })
        : undefined;

    const appCertificate =
      hostedZone && props?.appDomain
        ? new acm.Certificate(this, "AppCertificate", {
            domainName: props.appDomain,
            subjectAlternativeNames: [`www.${props.appDomain}`],
            validation: acm.CertificateValidation.fromDns(hostedZone),
          })
        : undefined;

    if (hostedZone && props?.appDomain) {
      // SES domain identity with automatic Route 53 DKIM records plus SPF/DMARC TXT records
      new ses.EmailIdentity(this, "SesDomainIdentity", {
        identity: ses.Identity.publicHostedZone(hostedZone),
      });
      new route53.TxtRecord(this, "SesSpfRecord", {
        zone: hostedZone,
        recordName: props.appDomain,
        values: ["v=spf1 include:amazonses.com ~all"],
      });
      new route53.TxtRecord(this, "SesDmarcRecord", {
        zone: hostedZone,
        recordName: `_dmarc.${props.appDomain}`,
        values: ["v=DMARC1; p=none;"],
      });

      if (props.sesReceiptRuleSetName && props.inboundEmailForwardTo) {
        new route53.MxRecord(this, "SesInboundMxRecord", {
          zone: hostedZone,
          recordName: props.appDomain,
          values: [{ priority: 10, hostName: `inbound-smtp.${this.region}.amazonaws.com` }],
        });

        const inboundMailBucket = new s3.Bucket(this, "InboundMailBucket", {
          encryption: s3.BucketEncryption.S3_MANAGED,
          blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
          enforceSSL: true,
          lifecycleRules: [
            {
              id: "ExpireInboundMail",
              prefix: "inbound/",
              expiration: cdk.Duration.days(30),
            },
          ],
          removalPolicy: cdk.RemovalPolicy.DESTROY,
          autoDeleteObjects: true,
        });

        const mailForwardFn = new lambdaNodejs.NodejsFunction(this, "MailForwardHandler", {
          runtime: lambda.Runtime.NODEJS_22_X,
          architecture: lambda.Architecture.ARM_64,
          entry: path.join(__dirname, "../../services/api/src/mail-forward-lambda.ts"),
          handler: "handler",
          timeout: cdk.Duration.seconds(30),
          memorySize: 256,
          bundling: {
            format: lambdaNodejs.OutputFormat.ESM,
            target: "node22",
            mainFields: ["module", "main"],
            banner:
              "import { createRequire } from 'module'; const require = createRequire(import.meta.url);",
          },
          environment: {
            INBOUND_MAIL_BUCKET: inboundMailBucket.bucketName,
            INBOUND_MAIL_PREFIX: "inbound/",
            APP_DOMAIN: props.appDomain,
            FORWARD_FROM_EMAIL: `forwarder@${props.appDomain}`,
            FORWARD_TO_EMAIL: props.inboundEmailForwardTo,
          },
        });
        inboundMailBucket.grantRead(mailForwardFn);
        mailForwardFn.addToRolePolicy(
          new iam.PolicyStatement({
            sid: "AllowSesForwardRawEmail",
            effect: iam.Effect.ALLOW,
            actions: ["ses:SendRawEmail", "ses:SendEmail"],
            resources: [`arn:aws:ses:${this.region}:${this.account}:identity/*`],
          }),
        );

        const existingRuleSet = ses.ReceiptRuleSet.fromReceiptRuleSetName(
          this,
          "ExistingReceiptRuleSet",
          props.sesReceiptRuleSetName,
        );
        existingRuleSet.addRule("CatchAllInboundForwardRule", {
          receiptRuleName: `smartlabels-catchall-${props.appDomain.replace(/[^a-zA-Z0-9-]/g, "-")}`,
          recipients: [props.appDomain],
          scanEnabled: true,
          tlsPolicy: ses.TlsPolicy.OPTIONAL,
          actions: [
            new sesActions.S3({
              bucket: inboundMailBucket,
              objectKeyPrefix: "inbound/",
            }),
            new sesActions.Lambda({
              function: mailForwardFn,
              invocationType: sesActions.LambdaInvocationType.EVENT,
            }),
          ],
        });
      }
    }

    // Network: keep existing VPC and subnet definitions unchanged to avoid DB replacement,
    // then strip the NAT Gateway, EIP, and private default routes below (Lambdas use RDS Data API).
    const vpc = new ec2.Vpc(this, "AppVpc", {
      maxAzs: 2,
      natGateways: 1,
      subnetConfiguration: [
        { name: "Public", subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 },
        { name: "Private", subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS, cidrMask: 24 },
      ],
    });
    vpc.addGatewayEndpoint("S3Endpoint", {
      service: ec2.GatewayVpcEndpointAwsService.S3,
    });

    // Remove NAT Gateway + EIP + default NAT routes to eliminate the ongoing hourly NAT charge
    const removedDefaultRoutes: ec2.CfnRoute[] = [];
    for (const subnet of vpc.publicSubnets) {
      subnet.node.tryRemoveChild("NATGateway");
      subnet.node.tryRemoveChild("EIP");
    }
    for (const subnet of vpc.privateSubnets) {
      const dr = subnet.node.tryFindChild("DefaultRoute") as ec2.CfnRoute | undefined;
      if (dr) {
        removedDefaultRoutes.push(dr);
        subnet.node.tryRemoveChild("DefaultRoute");
      }
    }

    // Security groups retained in-place to avoid destructive replacement while Aurora stays private
    const apiSecurityGroup = new ec2.SecurityGroup(this, "ApiLambdaSg", {
      vpc,
      description: "Security group for Smart Labels API Lambda",
      allowAllOutbound: true,
    });

    const dbSecurityGroup = new ec2.SecurityGroup(this, "AuroraSg", {
      vpc,
      description: "Security group for Smart Labels Aurora PostgreSQL Serverless v2",
      allowAllOutbound: false,
    });
    dbSecurityGroup.addIngressRule(
      apiSecurityGroup,
      ec2.Port.tcp(5432),
      "Allow PostgreSQL access from API Lambda",
    );

    // Aurora PostgreSQL 16.11 Serverless v2 (min 0 ACU auto-pause + RDS Data API enabled)
    const dbCluster = new rds.DatabaseCluster(this, "Database", {
      engine: rds.DatabaseClusterEngine.auroraPostgres({
        version: rds.AuroraPostgresEngineVersion.VER_16_11,
      }),
      defaultDatabaseName: "smartlabels",
      credentials: rds.Credentials.fromGeneratedSecret("smartlabels_admin"),
      enableDataApi: true,
      serverlessV2MinCapacity: 0,
      serverlessV2MaxCapacity: 4,
      serverlessV2AutoPauseDuration: cdk.Duration.minutes(15),
      writer: rds.ClusterInstance.serverlessV2("Writer"),
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      securityGroups: [dbSecurityGroup],
      storageEncrypted: true,
      backup: { retention: cdk.Duration.days(7) },
      deletionProtection: true,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    // Clear stale DependsOn references from Database/Writer to removed NAT default routes
    const cfnWriter = dbCluster.node.tryFindChild("Writer")?.node.defaultChild as
      | cdk.CfnResource
      | undefined;
    if (cfnWriter) {
      for (const dr of removedDefaultRoutes) {
        cfnWriter.removeResourceDependency(dr);
      }
      const validAssocIds = vpc.privateSubnets
        .map((s) => s.node.tryFindChild("RouteTableAssociation") as cdk.CfnResource | undefined)
        .filter((r): r is cdk.CfnResource => Boolean(r))
        .map((r) => this.getLogicalId(r));
      if (validAssocIds.length > 0) {
        cfnWriter.addOverride("DependsOn", validAssocIds);
      }
    }

    // Cognito User Pool for email sign-in
    const userPoolEmail =
      hasCustomDomain && props?.sesFromEmail && props?.appDomain
        ? cognito.UserPoolEmail.withSES({
            fromEmail: props.sesFromEmail,
            fromName: "Smart Labels",
            sesRegion: "us-east-1",
            sesVerifiedDomain: props.appDomain,
          })
        : undefined;

    const userPool = new cognito.UserPool(this, "UserPool", {
      userPoolName: "smartlabels-users",
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      autoVerify: { email: true },
      email: userPoolEmail,
      passwordPolicy: {
        minLength: 8,
        requireLowercase: true,
        requireUppercase: true,
        requireDigits: true,
        requireSymbols: false,
      },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    const userPoolClient = userPool.addClient("AppClient", {
      userPoolClientName: "smartlabels-app-client",
      authFlows: {
        userSrp: true,
        userPassword: true,
      },
      generateSecret: false,
    });

    // Private S3 bucket for photos, thumbnails, and auto-expiring generated PDFs
    const mediaBucket = new s3.Bucket(this, "MediaBucket", {
      encryption: s3.BucketEncryption.S3_MANAGED,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      lifecycleRules: [
        {
          id: "ExpireTempPdfs",
          prefix: "pdfs/temp/",
          expiration: cdk.Duration.days(1),
        },
      ],
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    // Web companion static bucket + CloudFront OAC distribution
    const webBucket = new s3.Bucket(this, "WebBucket", {
      encryption: s3.BucketEncryption.S3_MANAGED,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    const securityHeadersPolicy = new cloudfront.ResponseHeadersPolicy(
      this,
      "SecurityHeadersPolicy",
      {
        comment: "HTTP security headers for Smart Labels web companion",
        securityHeadersBehavior: {
          strictTransportSecurity: {
            accessControlMaxAge: cdk.Duration.days(730),
            includeSubdomains: true,
            override: true,
          },
          contentTypeOptions: { override: true },
          frameOptions: {
            frameOption: cloudfront.HeadersFrameOption.DENY,
            override: true,
          },
          referrerPolicy: {
            referrerPolicy: cloudfront.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN,
            override: true,
          },
          contentSecurityPolicy: {
            contentSecurityPolicy:
              "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob: https://*.s3.us-east-1.amazonaws.com https://*.s3.amazonaws.com; connect-src 'self' https://*.execute-api.us-east-1.amazonaws.com https://cognito-idp.us-east-1.amazonaws.com https://*.s3.us-east-1.amazonaws.com https://*.s3.amazonaws.com; frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
            override: true,
          },
        },
      },
    );

    const distribution = new cloudfront.Distribution(this, "WebDistribution", {
      defaultRootObject: "index.html",
      domainNames:
        hasCustomDomain && props?.appDomain
          ? [props.appDomain, `www.${props.appDomain}`]
          : undefined,
      certificate: appCertificate,
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(webBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        responseHeadersPolicy: securityHeadersPolicy,
      },
      errorResponses: [
        {
          httpStatus: 403,
          responseHttpStatus: 200,
          responsePagePath: "/index.html",
          ttl: cdk.Duration.minutes(5),
        },
        {
          httpStatus: 404,
          responseHttpStatus: 200,
          responsePagePath: "/index.html",
          ttl: cdk.Duration.minutes(5),
        },
      ],
    });

    if (hostedZone && props?.appDomain) {
      const cfTarget = route53.RecordTarget.fromAlias(
        new targets.CloudFrontTarget(distribution),
      );
      new route53.ARecord(this, "ApexAliasRecord", {
        zone: hostedZone,
        recordName: props.appDomain,
        target: cfTarget,
      });
      new route53.AaaaRecord(this, "ApexAaaaAliasRecord", {
        zone: hostedZone,
        recordName: props.appDomain,
        target: cfTarget,
      });
      new route53.ARecord(this, "WwwAliasRecord", {
        zone: hostedZone,
        recordName: `www.${props.appDomain}`,
        target: cfTarget,
      });
      new route53.AaaaRecord(this, "WwwAaaaAliasRecord", {
        zone: hostedZone,
        recordName: `www.${props.appDomain}`,
        target: cfTarget,
      });
    }

    const appBaseUrl = props?.appDomain
      ? `https://${props.appDomain}`
      : `https://${distribution.distributionDomainName}`;
    const extraAllowedOrigins =
      hasCustomDomain && props?.appDomain ? [`https://www.${props.appDomain}`] : [];
    const allowedOrigins = [appBaseUrl, ...extraAllowedOrigins];

    // Lock MediaBucket CORS strictly to the web app origin(s)
    mediaBucket.addCorsRule({
      allowedMethods: [s3.HttpMethods.GET, s3.HttpMethods.PUT, s3.HttpMethods.HEAD],
      allowedOrigins,
      allowedHeaders: ["Content-Type", "Content-Length", "x-amz-*"],
      maxAge: 3600,
    });

    // Node.js 22 ARM64 Event Function Lambda outside VPC using RDS Data API (no NAT required)
    const apiFn = new lambdaNodejs.NodejsFunction(this, "ApiHandler", {
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      entry: path.join(__dirname, "../../services/api/src/lambda.ts"),
      handler: "handler",
      timeout: cdk.Duration.seconds(29),
      memorySize: 512,
      bundling: {
        format: lambdaNodejs.OutputFormat.ESM,
        target: "node22",
        mainFields: ["module", "main"],
        banner:
          "import { createRequire } from 'module'; const require = createRequire(import.meta.url);",
      },
      environment: {
        MEDIA_BUCKET: mediaBucket.bucketName,
        DB_CLUSTER_ARN: dbCluster.clusterArn,
        DB_SECRET_ARN: dbCluster.secret?.secretArn ?? "",
        DB_NAME: "smartlabels",
        APP_BASE_URL: appBaseUrl,
        APP_EXTRA_ORIGINS: extraAllowedOrigins.join(","),
        BEDROCK_VISION_MODEL_ID: visionModelProfile,
        BEDROCK_EMBED_MODEL_ID: embedModelId,
        COGNITO_USER_POOL_ID: userPool.userPoolId,
        ADMIN_EMAILS: process.env.ADMIN_EMAILS ?? "",
        MONTHLY_VISION_SCAN_LIMIT: process.env.MONTHLY_VISION_SCAN_LIMIT ?? "25",
        MONTHLY_ASK_LIMIT: process.env.MONTHLY_ASK_LIMIT ?? "50",
      },
    });

    mediaBucket.grantReadWrite(apiFn);
    dbCluster.grantDataApiAccess(apiFn);

    apiFn.addToRolePolicy(
      new iam.PolicyStatement({
        sid: "ReadCognitoUsersForAdminReport",
        effect: iam.Effect.ALLOW,
        actions: ["cognito-idp:ListUsers"],
        resources: [userPool.userPoolArn],
      }),
    );

    // One-shot idempotent schema migration Lambda outside VPC using RDS Data API
    const migrateFn = new lambdaNodejs.NodejsFunction(this, "DbMigrateFunction", {
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      entry: path.join(__dirname, "../../services/api/src/migrate-lambda.ts"),
      handler: "handler",
      timeout: cdk.Duration.seconds(120),
      memorySize: 256,
      bundling: {
        format: lambdaNodejs.OutputFormat.ESM,
        target: "node22",
        mainFields: ["module", "main"],
        banner:
          "import { createRequire } from 'module'; const require = createRequire(import.meta.url);",
      },
      environment: {
        DB_CLUSTER_ARN: dbCluster.clusterArn,
        DB_SECRET_ARN: dbCluster.secret?.secretArn ?? "",
        DB_NAME: "smartlabels",
      },
    });
    dbCluster.grantDataApiAccess(migrateFn);

    // Least-privilege Bedrock IAM policy (includes BOTH inference profile ARN and wildcard-region foundation model ARN)
    apiFn.addToRolePolicy(
      new iam.PolicyStatement({
        sid: "InvokeBedrockNovaAndTitan",
        effect: iam.Effect.ALLOW,
        actions: ["bedrock:InvokeModel"],
        resources: [
          `arn:aws:bedrock:${this.region}:${this.account}:inference-profile/us.amazon.nova-*`,
          "arn:aws:bedrock:*::foundation-model/amazon.nova-*",
          `arn:aws:bedrock:${this.region}::foundation-model/${embedModelId}`,
        ],
      }),
    );

    // API Gateway HTTP API with native Cognito JWT authorizer
    const jwtAuthorizer = new apigwv2Authorizers.HttpUserPoolAuthorizer(
      "CognitoAuthorizer",
      userPool,
      {
        userPoolClients: [userPoolClient],
      },
    );

    const apiIntegration = new apigwv2Integrations.HttpLambdaIntegration(
      "ApiLambdaIntegration",
      apiFn,
    );

    const httpApi = new apigwv2.HttpApi(this, "HttpApi", {
      apiName: "smartlabels-http-api",
      corsPreflight: {
        allowHeaders: ["Content-Type", "Authorization", "X-Workspace-Id"],
        allowMethods: [
          apigwv2.CorsHttpMethod.GET,
          apigwv2.CorsHttpMethod.POST,
          apigwv2.CorsHttpMethod.PUT,
          apigwv2.CorsHttpMethod.PATCH,
          apigwv2.CorsHttpMethod.DELETE,
          apigwv2.CorsHttpMethod.OPTIONS,
        ],
        allowOrigins: allowedOrigins,
        maxAge: cdk.Duration.minutes(10),
      },
      defaultAuthorizer: jwtAuthorizer,
      defaultIntegration: apiIntegration,
    });

    // Apply API Gateway throttling on the default stage to guard Bedrock & Aurora from bursts
    const cfnDefaultStage = httpApi.defaultStage?.node.defaultChild as
      | apigwv2.CfnStage
      | undefined;
    if (cfnDefaultStage) {
      cfnDefaultStage.defaultRouteSettings = {
        throttlingBurstLimit: 50,
        throttlingRateLimit: 25,
      };
    }

    // Public unauthenticated health probe
    httpApi.addRoutes({
      path: "/health",
      methods: [apigwv2.HttpMethod.GET],
      integration: apiIntegration,
      authorizer: new apigwv2.HttpNoneAuthorizer(),
    });

    // Allow browser CORS preflight requests without JWT auth (otherwise $default JWT authorizer returns 401)
    httpApi.addRoutes({
      path: "/{proxy+}",
      methods: [apigwv2.HttpMethod.OPTIONS],
      integration: apiIntegration,
      authorizer: new apigwv2.HttpNoneAuthorizer(),
    });

    // Operational CloudWatch Alarms for API Lambda & HTTP API
    const alertsTopic = props?.alarmAlertEmail
      ? new sns.Topic(this, "AlertsTopic", {
          displayName: "Smart Labels Operational Alerts",
        })
      : undefined;
    if (alertsTopic && props?.alarmAlertEmail) {
      alertsTopic.addSubscription(
        new snsSubscriptions.EmailSubscription(props.alarmAlertEmail),
      );
    }

    const apiErrorsAlarm = new cloudwatch.Alarm(this, "ApiLambdaErrorsAlarm", {
      alarmDescription: "Smart Labels API Lambda reported execution errors",
      metric: apiFn.metricErrors({ period: cdk.Duration.minutes(5) }),
      threshold: 3,
      evaluationPeriods: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });
    const apiThrottlesAlarm = new cloudwatch.Alarm(this, "ApiLambdaThrottlesAlarm", {
      alarmDescription: "Smart Labels API Lambda is being throttled",
      metric: apiFn.metricThrottles({ period: cdk.Duration.minutes(5) }),
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });
    const api5xxAlarm = new cloudwatch.Alarm(this, "ApiGateway5xxAlarm", {
      alarmDescription: "Smart Labels HTTP API returned 5xx responses",
      metric: httpApi.metricServerError({ period: cdk.Duration.minutes(5) }),
      threshold: 5,
      evaluationPeriods: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });

    if (alertsTopic) {
      const action = new cloudwatchActions.SnsAction(alertsTopic);
      apiErrorsAlarm.addAlarmAction(action);
      apiThrottlesAlarm.addAlarmAction(action);
      api5xxAlarm.addAlarmAction(action);
    }

    if (props?.budgetAlertEmail) {
      const monthlyLimit = props.monthlyBudgetUsd ?? 50;
      new budgets.CfnBudget(this, "MonthlyCostBudget", {
        budget: {
          budgetName: "smartlabels-monthly-budget",
          budgetLimit: {
            amount: monthlyLimit,
            unit: "USD",
          },
          timeUnit: "MONTHLY",
          budgetType: "COST",
        },
        notificationsWithSubscribers: [
          {
            notification: {
              notificationType: "ACTUAL",
              comparisonOperator: "GREATER_THAN",
              threshold: 50,
              thresholdType: "PERCENTAGE",
            },
            subscribers: [
              { subscriptionType: "EMAIL", address: props.budgetAlertEmail },
            ],
          },
          {
            notification: {
              notificationType: "ACTUAL",
              comparisonOperator: "GREATER_THAN",
              threshold: 80,
              thresholdType: "PERCENTAGE",
            },
            subscribers: [
              { subscriptionType: "EMAIL", address: props.budgetAlertEmail },
            ],
          },
          {
            notification: {
              notificationType: "FORECASTED",
              comparisonOperator: "GREATER_THAN",
              threshold: 100,
              thresholdType: "PERCENTAGE",
            },
            subscribers: [
              { subscriptionType: "EMAIL", address: props.budgetAlertEmail },
            ],
          },
        ],
      });
    }

    new cdk.CfnOutput(this, "ApiUrl", {
      value: httpApi.apiEndpoint,
      description: "API Gateway HTTP API base URL",
    });
    new cdk.CfnOutput(this, "WebUrl", {
      value: appBaseUrl,
      description: "CloudFront Web Companion and App Links URL",
    });
    new cdk.CfnOutput(this, "UserPoolId", {
      value: userPool.userPoolId,
    });
    new cdk.CfnOutput(this, "UserPoolClientId", {
      value: userPoolClient.userPoolClientId,
    });
    new cdk.CfnOutput(this, "MediaBucketName", {
      value: mediaBucket.bucketName,
    });
    new cdk.CfnOutput(this, "WebBucketName", {
      value: webBucket.bucketName,
    });
    new cdk.CfnOutput(this, "DbClusterEndpoint", {
      value: dbCluster.clusterEndpoint.hostname,
    });
    new cdk.CfnOutput(this, "DbClusterArn", {
      value: dbCluster.clusterArn,
    });
    new cdk.CfnOutput(this, "DbSecretArn", {
      value: dbCluster.secret?.secretArn ?? "",
    });
    new cdk.CfnOutput(this, "DistributionId", {
      value: distribution.distributionId,
    });
    new cdk.CfnOutput(this, "MigrateFunctionName", {
      value: migrateFn.functionName,
    });
  }
}
