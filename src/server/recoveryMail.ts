import nodemailer from 'nodemailer';
import { count } from './monitoring';
import { createPasswordReset } from './accounts';
import { createEmailVerification } from './emailVerification';
import { publicOrigin } from './requestSecurity';
import { setTimeout as delay } from 'node:timers/promises';

export function recoveryMailConfig() {
  const host = process.env.SMTP_HOST, from = process.env.SMTP_FROM, origin = publicOrigin();
  if (!host || !from || !origin) return null;
  try {
    const port = Number(process.env.SMTP_PORT ?? 587);
    const local = ['127.0.0.1', 'localhost', '[::1]'].includes(host);
    if (!Number.isInteger(port) || port < 1 || port > 65535 || /[\r\n]/.test(from + host)
      || !!process.env.SMTP_USER !== !!process.env.SMTP_PASSWORD) return null;
    return { origin, from, options: { host, port, secure: port === 465, requireTLS: !local && port !== 465,
      ignoreTLS: local && port !== 465, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000,
      ...(process.env.SMTP_USER ? { auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD! } } : {}),
    } };
  } catch { return null; }
}

let activeDeliveries = 0;
/**
 * SMTP work happens after the response, keeping account existence out of
 * response timings. `prepare` runs then and returns the message, or null.
 */
function queueMail(metric: string, prepare: (origin: string) => { to: string; subject: string; text: string } | null) {
  const config = recoveryMailConfig();
  if (!config) return false;
  setImmediate(() => {
    if (activeDeliveries >= 10) { count(`${metric}_failures`); return; }
    activeDeliveries++;
    void (async () => {
      const message = prepare(config.origin);
      if (!message) return;
      const transport = nodemailer.createTransport(config.options);
      for (let attempt = 0; ; attempt++) {
        try {
          await transport.sendMail({ from: config.from, to: message.to, subject: message.subject, textEncoding: 'base64', text: message.text });
          count(`${metric}_sent`); break;
        } catch (error) {
          if (attempt >= 2) throw error;
          count(`${metric}_retries`); await delay(250 * 2 ** attempt);
        }
      }
    })().catch(() => count(`${metric}_failures`)).finally(() => { activeDeliveries--; });
  });
  return true;
}

export const queuePasswordReset = (email: string) => queueMail('recovery_mail', origin => {
  const reset = createPasswordReset(email);
  return reset && { to: reset.email, subject: 'Reset your Iko Connect password',
    text: `Use this link to choose a new password:\n\n${origin}/reset-password/${reset.token}/\n\nThis link expires in 30 minutes and can be used once. If you did not request it, you can ignore this email.` };
});

export const queueEmailVerification = (userId: string) => queueMail('verification_mail', origin => {
  const verification = createEmailVerification(userId);
  return verification && { to: verification.email, subject: 'Confirm your Iko Connect email address',
    text: `Confirm this address to start using Iko Connect:\n\n${origin}/verify-email/${verification.token}/\n\nThis link expires in 24 hours. If you did not create an account, you can ignore this email; the account is removed after 7 days.` };
});

/** Registration needs a way to prove the address: closed in production when email is not configured. */
export const emailVerificationRequired = () => !!recoveryMailConfig();
export const registrationOpen = () => emailVerificationRequired() || !import.meta.env.PROD;

export function notifyPasswordChanged(email: string) {
  const config = recoveryMailConfig();
  if (!config) return;
  void nodemailer.createTransport(config.options).sendMail({ from: config.from, to: email,
    subject: 'Your Iko Connect password changed', text: 'Your password was changed and all devices were signed out. If you did not make this change, request a password reset immediately.',
  }).catch(() => count('recovery_mail_failures'));
}
