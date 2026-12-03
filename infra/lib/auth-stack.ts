import { CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib'
import * as cognito from 'aws-cdk-lib/aws-cognito'
import type { Construct } from 'constructs'
import type { EnvConfig } from './config.js'

export interface AuthStackProps extends StackProps {
  readonly config: EnvConfig
}

/**
 * Sign-in (specs/sign-in.md): one invite-only Cognito user pool per environment, two-step
 * sign-in with an authenticator app. The web client lives in the hosting stack, because it
 * has to know the site's address.
 * The Lite plan has no monthly charge for the first 10,000 users.
 */
export class AuthStack extends Stack {
  readonly userPool: cognito.UserPool
  /** Address of the managed sign-in pages. */
  readonly signInDomain: string

  constructor(scope: Construct, id: string, props: AuthStackProps) {
    super(scope, id, props)
    const { config } = props

    this.userPool = new cognito.UserPool(this, 'Users', {
      userPoolName: `${config.prefix}-users`,
      featurePlan: cognito.FeaturePlan.LITE,
      selfSignUpEnabled: false,
      signInAliases: { email: true },
      signInCaseSensitive: false,
      autoVerify: { email: true },
      standardAttributes: { email: { required: true, mutable: true } },
      mfa: cognito.Mfa.REQUIRED,
      mfaSecondFactor: { sms: false, otp: true },
      passwordPolicy: {
        minLength: 12,
        requireLowercase: true,
        requireUppercase: true,
        requireDigits: true,
        requireSymbols: false,
        tempPasswordValidity: Duration.days(3),
      },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      userInvitation: {
        emailSubject: 'You are invited to the Work Platform',
        emailBody:
          'You have been invited to the Work Platform. Sign in with {username} and the temporary password {####}. You will set your own password and an authenticator app.',
      },
      deletionProtection: config.retainData,
      removalPolicy: config.retainData ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
    })

    const domain = this.userPool.addDomain('Domain', {
      cognitoDomain: { domainPrefix: config.authDomainPrefix },
    })

    this.signInDomain = domain.baseUrl()

    new CfnOutput(this, 'UserPoolId', { value: this.userPool.userPoolId })
    new CfnOutput(this, 'SignInDomain', { value: domain.baseUrl() })
  }
}
