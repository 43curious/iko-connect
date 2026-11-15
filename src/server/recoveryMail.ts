import nodemailer from 'nodemailer';
import { count } from './monitoring';
import { createPasswordReset } from './accounts';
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
/** SMTP work happens after the response, keeping account existence out of response timings. */
export function queuePasswordReset(email: string) {
  const config = recoveryMailConfig();
  if (!config) return false;
  setImmediate(() => {
    if (activeDeliveries >= 10) { count('recovery_mail_failures'); return; }
    activeDeliveries++;
    void (async () => {
      const reset = createPasswordReset(email);
      if (!reset) return;
      const url = `${config.origin}/reset-password/${reset.token}/`;
      const transport = nodemailer.createTransport(config.options);
      for (let attempt = 0; ; attempt++) {
        try {
          await transport.sendMail({ from: config.from, to: reset.email,
            subject: 'Reset your Iko Connect password', textEncoding: 'base64',
            text: `Use this link to choose a new password:\n\n${url}\n\nThis link expires in 30 minutes and can be used once. If you did not request it, you can ignore this email.`,
          });
          count('recovery_mail_sent'); break;
        } catch (error) {
          if (attempt >= 2) throw error;
          count('recovery_mail_retries'); await delay(250 * 2 ** attempt);
        }
      }
    })().catch(() => count('recovery_mail_failures')).finally(() => { activeDeliveries--; });
  });
  return true;
}

export function notifyPasswordChanged(email: string) {
  const config = recoveryMailConfig();
  if (!config) return;
  void nodemailer.createTransport(config.options).sendMail({ from: config.from, to: email,
    subject: 'Your Iko Connect password changed', text: 'Your password was changed and all devices were signed out. If you did not make this change, request a password reset immediately.',
  }).catch(() => count('recovery_mail_failures'));
}
