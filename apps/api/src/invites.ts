/**
 * Inviting people to sign in (specs/sign-in.md section 1.2, specs/people-admin.md DRAFT).
 * On AWS an invitation creates the person's Cognito account, and Cognito emails a temporary
 * password. Without Cognito (local development) there is nothing to send.
 */
export type InviteResult = 'invited' | 'resent' | 'already_active' | 'not_configured'

/** Sends (or re-sends) the sign-in invitation for an email address. */
export type Inviter = (email: string, options?: { resend?: boolean }) => Promise<InviteResult>

export const noInviter: Inviter = async () => 'not_configured'

export async function cognitoInviter(userPoolId: string): Promise<Inviter> {
  const { CognitoIdentityProviderClient, AdminCreateUserCommand } =
    await import('@aws-sdk/client-cognito-identity-provider')
  const client = new CognitoIdentityProviderClient({})
  const create = (email: string, resend: boolean) =>
    client.send(
      new AdminCreateUserCommand({
        UserPoolId: userPoolId,
        Username: email,
        UserAttributes: [
          { Name: 'email', Value: email },
          { Name: 'email_verified', Value: 'true' },
        ],
        DesiredDeliveryMediums: ['EMAIL'],
        ...(resend ? { MessageAction: 'RESEND' as const } : {}),
      }),
    )
  const named = (error: unknown) => (error as { name?: string } | null)?.name ?? ''
  return async (email, options = {}) => {
    try {
      await create(email, options.resend === true)
      return options.resend ? 'resent' : 'invited'
    } catch (error) {
      // The account is already there: send the temporary password again if it was never used.
      if (named(error) === 'UsernameExistsException' && !options.resend) {
        try {
          await create(email, true)
          return 'resent'
        } catch (again) {
          if (named(again) === 'UnsupportedUserStateException') return 'already_active'
          throw again
        }
      }
      // A person who has already set their password cannot be sent a temporary one.
      if (named(error) === 'UnsupportedUserStateException') return 'already_active'
      throw error
    }
  }
}
