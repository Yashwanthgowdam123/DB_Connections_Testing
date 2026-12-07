import { Resend } from 'resend';
import { sanitizeErrorMessage } from '@/lib/crypto/tokens';
import { getEnvConfig } from '@/lib/env';

export async function sendAdminOtpEmail(recipientEmail: string, otpCode: string): Promise<void> {
  const { resendApiKey, resendFromEmail } = getEnvConfig();
  const resend = new Resend(resendApiKey);

  const subject = 'Your Supabase Health Monitor Verification Code';

  const text = [
    'Supabase Health Monitor — Administrator Sign-In Verification',
    '',
    `Your six-digit verification code is: ${otpCode}`,
    '',
    'This code expires in 5 minutes and can only be used once.',
    '',
    'Security Notice:',
    'Never share this code with anyone. If you did not initiate this sign-in attempt, disregard this email and review your administrator access settings.',
  ].join('\n');

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${subject}</title>
  </head>
  <body style="margin:0;padding:0;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;">
            <tr>
              <td style="padding:24px 28px;border-bottom:1px solid #e2e8f0;background-color:#0f172a;">
                <p style="margin:0;font-size:15px;font-weight:600;color:#ffffff;letter-spacing:-0.01em;">
                  Supabase Health Monitor
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:28px;">
                <h1 style="margin:0 0 12px;font-size:18px;font-weight:600;color:#0f172a;">
                  Administrator Verification Code
                </h1>
                <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#475569;">
                  Use the single-use verification code below to continue signing in to your monitoring console.
                </p>
                <div style="margin:0 0 20px;padding:16px 20px;background-color:#f1f5f9;border:1px solid #cbd5e1;border-radius:6px;text-align:center;">
                  <span style="font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:28px;font-weight:700;letter-spacing:0.25em;color:#0f172a;">
                    ${otpCode}
                  </span>
                </div>
                <p style="margin:0 0 20px;font-size:13px;line-height:1.5;color:#475569;">
                  <strong>Expiration:</strong> This code is valid for <strong>5 minutes</strong> and allows up to 5 verification attempts.
                </p>
                <div style="padding-top:16px;border-top:1px solid #e2e8f0;">
                  <p style="margin:0;font-size:12px;line-height:1.5;color:#64748b;">
                    <strong>Security notice:</strong> Never share this verification code with anyone. If you did not request administrator access, you can safely ignore this email.
                  </p>
                </div>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const { error } = await resend.emails.send({
    from: resendFromEmail,
    to: [recipientEmail],
    subject,
    html,
    text,
  });

  if (error) {
    throw new Error(sanitizeErrorMessage(error.message || 'Unable to deliver verification email.'));
  }
}
