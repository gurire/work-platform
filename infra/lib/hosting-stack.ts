import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CfnOutput, Duration, Fn, RemovalPolicy, Size, Stack, type StackProps } from 'aws-cdk-lib'
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront'
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins'
import * as cw from 'aws-cdk-lib/aws-cloudwatch'
import * as cwActions from 'aws-cdk-lib/aws-cloudwatch-actions'
import * as cognito from 'aws-cdk-lib/aws-cognito'
import * as ec2 from 'aws-cdk-lib/aws-ec2'
import { DockerImageAsset, Platform } from 'aws-cdk-lib/aws-ecr-assets'
import * as iam from 'aws-cdk-lib/aws-iam'
import * as s3 from 'aws-cdk-lib/aws-s3'
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment'
import * as sns from 'aws-cdk-lib/aws-sns'
import * as subs from 'aws-cdk-lib/aws-sns-subscriptions'
import * as ssm from 'aws-cdk-lib/aws-ssm'
import * as cr from 'aws-cdk-lib/custom-resources'
import type { Construct } from 'constructs'
import type { EnvConfig } from './config.js'
import { serverSetupScript } from './server-setup.js'

/** The repository root, where the API Dockerfile build starts. */
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

/** The API listens here on the server; only CloudFront is meant to call it. */
const API_PORT = 3000

export interface HostingStackProps extends StackProps {
  readonly config: EnvConfig
  readonly attachmentsBucket: s3.IBucket
  readonly userPool: cognito.IUserPool
  /** Address of Cognito's managed sign-in pages. */
  readonly signInDomain: string
}

/**
 * Runs the platform on one small server (docs/adr/0009-one-small-server.md): the API and
 * PostgreSQL side by side on a single machine, the web app on S3 + CloudFront, a nightly
 * database backup to S3, and an email when the server stops answering. Sized for a few dozen
 * people at about a tenth of the cost of the managed design it replaces. Deployed only by
 * GitHub Actions, never from a laptop.
 */
export class HostingStack extends Stack {
  constructor(scope: Construct, id: string, props: HostingStackProps) {
    super(scope, id, props)
    const { config } = props
    const keep = config.retainData

    // One public subnet and nothing that bills by the hour: no NAT gateway, no load balancer.
    const vpc = new ec2.Vpc(this, 'Network', {
      maxAzs: 1,
      natGateways: 0,
      subnetConfiguration: [{ name: 'public', subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 }],
    })
    const subnet = vpc.publicSubnets[0]
    if (!subnet) throw new Error('The network must have a public subnet')

    // The database lives on its own disk, so replacing the server never touches the data.
    const data = new ec2.Volume(this, 'Data', {
      availabilityZone: subnet.availabilityZone,
      size: Size.gibibytes(8),
      volumeType: ec2.EbsDeviceVolumeType.GP3,
      encrypted: true,
      removalPolicy: keep ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
    })

    // Nightly database dumps, kept 30 days; restore steps are in docs/runbook.md.
    const backups = new s3.Bucket(this, 'Backups', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      lifecycleRules: [{ expiration: Duration.days(keep ? 30 : 7) }],
      removalPolicy: keep ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
      autoDeleteObjects: !keep,
    })

    // CDK builds apps/api/Dockerfile and pushes it to its own bootstrap repository at deploy
    // time, using its publishing role, so the GitHub deploy role needs no extra rights.
    const image = new DockerImageAsset(this, 'ApiImage', {
      directory: REPO_ROOT,
      file: 'apps/api/Dockerfile',
      platform: Platform.LINUX_ARM64,
    })

    const releaseParameter = `/${config.prefix}/release`
    const role = new iam.Role(this, 'ServerRole', {
      assumedBy: new iam.ServicePrincipal('ec2.amazonaws.com'),
      // Lets the owner open a shell from the AWS console (Session Manager): no SSH key, no open port.
      managedPolicies: [iam.ManagedPolicy.fromAwsManagedPolicyName('AmazonSSMManagedInstanceCore')],
    })
    props.attachmentsBucket.grantReadWrite(role)
    backups.grantReadWrite(role)
    image.repository.grantPull(role)
    role.addToPrincipalPolicy(
      new iam.PolicyStatement({
        actions: ['ssm:GetParameter'],
        resources: [
          this.formatArn({
            service: 'ssm',
            resource: 'parameter',
            resourceName: `${config.prefix}/release`,
          }),
        ],
      }),
    )
    // Adding a person sends their sign-in invitation; nothing else in Cognito is allowed.
    role.addToPrincipalPolicy(
      new iam.PolicyStatement({
        actions: ['cognito-idp:AdminCreateUser'],
        resources: [props.userPool.userPoolArn],
      }),
    )
    // The server attaches its own data disk, and only that disk.
    role.addToPrincipalPolicy(
      new iam.PolicyStatement({
        actions: ['ec2:AttachVolume'],
        resources: [
          this.formatArn({ service: 'ec2', resource: 'volume', resourceName: data.volumeId }),
          this.formatArn({ service: 'ec2', resource: 'instance', resourceName: '*' }),
        ],
      }),
    )

    role.addToPrincipalPolicy(
      new iam.PolicyStatement({
        actions: [
          'kms:CreateGrant',
          'kms:Decrypt',
          'kms:DescribeKey',
          'kms:GenerateDataKeyWithoutPlaintext',
          'kms:ReEncrypt*',
        ],
        resources: ['*'],
        conditions: { StringEquals: { 'kms:ViaService': `ec2.${this.region}.amazonaws.com` } },
      }),
    )

    const access = new ec2.SecurityGroup(this, 'ServerAccess', {
      vpc,
      description: 'Work Platform server: the API port only',
      allowAllOutbound: true,
    })
    // CloudFront reaches the API here. The API itself refuses any request that does not carry
    // the header CloudFront adds (WM_ORIGIN_SECRET), so the open port is not a way around it.
    access.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(API_PORT), 'API, called by CloudFront')

    // The machine image is looked up once, when the stack is first created, and then stays
    // the same: a newer image must never replace the server as a side effect of a deploy.
    // To move to a newer image on purpose, change the id below (see the runbook).
    const imageLookup = new cr.AwsCustomResource(this, 'ServerImage', {
      onUpdate: {
        service: 'SSM',
        action: 'getParameter',
        parameters: {
          Name: '/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64',
        },
        physicalResourceId: cr.PhysicalResourceId.of('server-image-1'),
      },
      policy: cr.AwsCustomResourcePolicy.fromSdkCalls({
        resources: cr.AwsCustomResourcePolicy.ANY_RESOURCE,
      }),
      installLatestAwsSdk: false,
    })
    const userData = ec2.UserData.custom(
      serverSetupScript({
        region: this.region,
        releaseParameter,
        backupBucket: backups.bucketName,
        dataVolumeId: data.volumeId,
      }),
    )
    const server = new ec2.Instance(this, 'Server', {
      vpc,
      vpcSubnets: { subnets: [subnet] },
      instanceType: ec2.InstanceType.of(ec2.InstanceClass.T4G, ec2.InstanceSize.MICRO),
      machineImage: {
        getImage: () => ({
          imageId: imageLookup.getResponseField('Parameter.Value'),
          osType: ec2.OperatingSystemType.LINUX,
          userData,
        }),
      },
      userData,
      role,
      securityGroup: access,
      requireImdsv2: true,
      blockDevices: [
        {
          deviceName: '/dev/xvda',
          volume: ec2.BlockDeviceVolume.ebs(12, {
            volumeType: ec2.EbsDeviceVolumeType.GP3,
            encrypted: true,
          }),
        },
      ],
    })

    // A fixed address, so the name CloudFront calls stays the same if the server is replaced.
    const address = new ec2.CfnEIP(this, 'Address', { domain: 'vpc' })
    new ec2.CfnEIPAssociation(this, 'AddressOfServer', {
      allocationId: address.attrAllocationId,
      instanceId: server.instanceId,
    })
    const serverName = Fn.join('', [
      'ec2-',
      Fn.join('-', Fn.split('.', address.attrPublicIp)),
      `.${this.region}.compute.amazonaws.com`,
    ])
    // Known only inside this AWS account: CloudFront sends it, the API checks it.
    const originSecret = Fn.select(2, Fn.split('/', this.stackId))

    // The web app: a private bucket served only through CloudFront.
    const web = new s3.Bucket(this, 'Web', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    })
    // /api/... goes to the API without the /api prefix, as the Vite dev server does.
    const stripApi = new cloudfront.Function(this, 'StripApi', {
      code: cloudfront.FunctionCode.fromInline(
        "function handler(event) { var r = event.request; r.uri = r.uri.replace(/^\\/api/, '') || '/'; return r; }",
      ),
      runtime: cloudfront.FunctionRuntime.JS_2_0,
    })
    const site = new cloudfront.Distribution(this, 'Site', {
      defaultRootObject: 'index.html',
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(web),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      },
      additionalBehaviors: {
        '/api/*': {
          origin: new origins.HttpOrigin(serverName, {
            protocolPolicy: cloudfront.OriginProtocolPolicy.HTTP_ONLY,
            httpPort: API_PORT,
            readTimeout: Duration.seconds(60),
            customHeaders: { 'x-wm-origin': originSecret },
          }),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
          functionAssociations: [
            { function: stripApi, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST },
          ],
        },
      },
    })

    // The browser's sign-in client. It is made here, not with the user pool, because Cognito
    // only sends people back to addresses it has been told about, and the site's address is
    // only known once the distribution exists.
    const siteUrl = `https://${site.distributionDomainName}/`
    const webClient = new cognito.UserPoolClient(this, 'WebClient', {
      userPool: props.userPool,
      userPoolClientName: `${config.prefix}-web`,
      generateSecret: false,
      authFlows: { userSrp: true },
      preventUserExistenceErrors: true,
      supportedIdentityProviders: [cognito.UserPoolClientIdentityProvider.COGNITO],
      oAuth: {
        flows: { authorizationCodeGrant: true },
        scopes: [cognito.OAuthScope.OPENID, cognito.OAuthScope.EMAIL, cognito.OAuthScope.PROFILE],
        callbackUrls: [siteUrl, ...config.appUrls],
        logoutUrls: [siteUrl, ...config.appUrls],
      },
      idTokenValidity: Duration.hours(1),
      accessTokenValidity: Duration.hours(1),
      refreshTokenValidity: Duration.hours(12),
      enableTokenRevocation: true,
    })

    // The release note. Each deploy rewrites it; the server reads it every minute and runs
    // the API image and settings it names (lib/server-setup.ts).
    const firstAdmin = process.env['WM_FIRST_ADMIN_EMAIL']
    new ssm.StringParameter(this, 'Release', {
      parameterName: releaseParameter,
      description: 'Which API image the server runs, and its settings. Written by each deploy.',
      stringValue: this.toJsonString({
        image: image.imageUri,
        env: {
          NODE_ENV: 'production',
          HOST: '0.0.0.0',
          PORT: String(API_PORT),
          AWS_REGION: this.region,
          WM_FILES_BUCKET: props.attachmentsBucket.bucketName,
          WM_ORIGIN_SECRET: originSecret,
          COGNITO_USER_POOL_ID: props.userPool.userPoolId,
          COGNITO_CLIENT_ID: webClient.userPoolClientId,
          // The web app reads the sign-in address from the API (GET /config).
          COGNITO_DOMAIN: props.signInDomain,
          // Lets the first org admin into an empty database (specs/people-admin.md).
          ...(firstAdmin ? { WM_FIRST_ADMIN_EMAIL: firstAdmin } : {}),
        },
      }),
    })

    const dist = join(REPO_ROOT, 'apps', 'web', 'dist')
    if (existsSync(join(dist, 'index.html'))) {
      new s3deploy.BucketDeployment(this, 'WebFiles', {
        sources: [s3deploy.Source.asset(dist)],
        destinationBucket: web,
        distribution: site,
        distributionPaths: ['/*'],
      })
    }

    // Downtime alerts: an email to the owner and the deputy when the server stops answering.
    const alerts = new sns.Topic(this, 'Alerts', {
      displayName: `Work Platform ${config.name} alerts`,
    })
    for (const email of config.alertEmails)
      alerts.addSubscription(new subs.EmailSubscription(email))
    const down = new cw.Alarm(this, 'ServerDown', {
      alarmDescription: 'The server is failing its status checks. See docs/runbook.md.',
      metric: new cw.Metric({
        namespace: 'AWS/EC2',
        metricName: 'StatusCheckFailed',
        dimensionsMap: { InstanceId: server.instanceId },
        period: Duration.minutes(1),
        statistic: 'Maximum',
      }),
      threshold: 1,
      comparisonOperator: cw.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      evaluationPeriods: 3,
      treatMissingData: cw.TreatMissingData.BREACHING,
    })
    down.addAlarmAction(new cwActions.SnsAction(alerts))
    down.addOkAction(new cwActions.SnsAction(alerts))

    new CfnOutput(this, 'SiteUrl', { value: siteUrl })
    new CfnOutput(this, 'WebClientId', { value: webClient.userPoolClientId })
    new CfnOutput(this, 'ServerId', { value: server.instanceId })
    new CfnOutput(this, 'BackupsBucket', { value: backups.bucketName })
    new CfnOutput(this, 'FilesBucket', { value: props.attachmentsBucket.bucketName })
  }
}
