import { mkdtempSync, chmodSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { SMTPServer } from 'smtp-server';
const directory = mkdtempSync(join(tmpdir(), 'iko-e2e-'));
const key = join(directory,'key.pem'), cert = join(directory,'cert.pem');
execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-sha256','-nodes','-keyout',key,'-out',cert,'-days','1','-subj','/CN=localhost'],{stdio:'ignore'});
chmodSync(key,0o600);
const mailDirectory = join(directory, 'mail');
mkdirSync(mailDirectory, {mode:0o700}); mkdirSync('.test-auth', {recursive:true,mode:0o700});
let rejectFirstMessage = true;
const smtp = new SMTPServer({ authOptional: true, disabledCommands: ['AUTH', 'STARTTLS'], logger: false,
  onData(stream, session, done) {
    const chunks = []; stream.on('data', chunk => chunks.push(chunk));
    stream.on('end', () => {
      if (rejectFirstMessage) { rejectFirstMessage = false; return done(Object.assign(new Error('Temporary test SMTP failure'), {responseCode:451})); }
      for (const recipient of session.envelope.rcptTo) {
        const hash = createHash('sha256').update(recipient.address).digest('hex');
        writeFileSync(join(mailDirectory, `${hash}-${randomUUID()}.eml`), Buffer.concat(chunks), {mode:0o600});
      }
      done();
    });
  },
});
await new Promise(resolve => smtp.listen(0, '127.0.0.1', resolve));
const smtpAddress = smtp.server.address();
const databasePath = join(directory, 'test.sqlite');
writeFileSync('.test-auth/server.json', JSON.stringify({databasePath, mailDirectory}), {mode:0o600});
const server = spawn(process.execPath, ['dist/server/entry.mjs'], { stdio: 'inherit', env: { ...process.env, IKO_DATABASE_PATH: databasePath, HOST: '127.0.0.1', PORT: '4361', SERVER_CERT_PATH: cert, SERVER_KEY_PATH: key,
  IKO_PUBLIC_URL: 'https://localhost:4361', IKO_TRUST_PROXY: 'true', SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtpAddress.port), SMTP_FROM: 'reset@example.test', SMTP_USER: '', SMTP_PASSWORD: '' } });
const stop = () => server.kill('SIGTERM');
process.on('SIGINT', stop); process.on('SIGTERM', stop);
server.on('exit', code => { smtp.close(); rmSync(directory, { recursive: true, force: true }); rmSync('.test-auth/server.json', {force:true}); process.exit(code ?? 0); });
