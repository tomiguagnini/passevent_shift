import { randomUUID } from 'node:crypto';
import { link, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { join, resolve } from 'node:path';
import nodemailer from 'nodemailer';
import type SMTPTransport from 'nodemailer/lib/smtp-transport/index.js';
import { config } from '../../config.js';
import { bookingManagementPath } from '../booking-access/token.js';
import type { NoticeChannel, NoticeKind } from './outbox.js';
import { bookingNoticeLogoCid, renderBookingNoticeHtml } from './template.js';

const logoPath = new URL('../../../assets/passevent-email.png', import.meta.url);

type DeliveryBase = { from: string; origin: string };
type DeliveryConfiguration = DeliveryBase & (
  { channel: 'preview'; directory: string } | { channel: 'smtp'; smtp: SMTPTransport.Options }
);

export type OutgoingNotice = {
  id: string;
  bookingId: string;
  kind: NoticeKind;
  recipientEmail: string;
  bookingCode: string;
  clubName: string;
  resourceName: string;
  timeZone: string;
  startsAt: Date;
  createdAt: Date;
  paymentStatus: string;
};

type SmtpConnection = Pick<SMTPTransport.Options, 'host' | 'port' | 'secure' | 'auth'>;

// null means SMTP is disabled. undefined means the configuration is incomplete or invalid.
function readSmtpConnection(): SmtpConnection | null | undefined {
  const host = process.env.SMTP_HOST?.trim();
  const rawPort = process.env.SMTP_PORT?.trim();
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS;
  if (host || rawPort || user || pass) {
    const port = Number(rawPort);
    if (!host || (!isIP(host) && !/^[\da-z.-]+$/i.test(host))
      || !rawPort || !/^\d{1,5}$/.test(rawPort) || port < 1 || port > 65_535 || !user || !pass?.trim()) return;
    return { host, port, secure: port === 465 || port === 2465, auth: { user, pass } };
  }

  const smtpUrl = process.env.SMTP_URL?.trim();
  if (!smtpUrl) return null;
  try {
    const url = new URL(smtpUrl);
    if (!url.hostname || !['smtp:', 'smtps:'].includes(url.protocol)) return;
    const secure = url.protocol === 'smtps:';
    return {
      host: url.hostname, port: Number(url.port) || (secure ? 465 : 587), secure,
      auth: url.username ? { user: decodeURIComponent(url.username), pass: decodeURIComponent(url.password) } : undefined,
    };
  } catch { return undefined; }
}

export function readDeliveryConfiguration(): DeliveryConfiguration | undefined {
  const origin = config.appOrigin ?? (config.production ? undefined : 'http://localhost:5173');
  if (!origin || (!origin.startsWith('https://') && (config.production || !origin.startsWith('http://')))) return undefined;

  const connection = readSmtpConnection();
  const from = process.env.MAIL_FROM?.trim();
  if (connection === null) {
    if (config.production) return undefined;
    return {
      channel: 'preview', origin, from: from || 'PassEvent Shift <turnos@passevent-shift.invalid>',
      directory: resolve(process.env.MAIL_PREVIEW_DIR?.trim() || '.local/mail'),
    };
  }
  if (!connection || !from) return undefined;

  return {
    channel: 'smtp', from, origin,
    smtp: {
      ...connection,
      requireTLS: !connection.secure,
      dnsTimeout: 10_000,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 30_000,
      disableFileAccess: true,
      disableUrlAccess: true,
    },
  };
}

export function validateMailEnvironment() {
  if (readSmtpConnection() === null && !process.env.MAIL_FROM?.trim()) return;
  if (readDeliveryConfiguration()?.channel !== 'smtp') {
    throw new Error('Para enviar correos, completá SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS y MAIL_FROM, o usá SMTP_URL y MAIL_FROM.');
  }
}

async function noticeMessage(notice: OutgoingNotice, options: DeliveryBase) {
  const bookingTime = new Intl.DateTimeFormat('es-AR', {
    timeZone: notice.timeZone, dateStyle: 'full', timeStyle: 'short', hourCycle: 'h23',
  }).format(notice.startsAt);
  const managementUrl = new URL(bookingManagementPath(notice.bookingId), options.origin).href;
  const confirmed = notice.kind === 'confirmed';
  const title = confirmed ? 'Tu turno está confirmado' : 'Tu turno fue cancelado';
  let paymentInstruction = '';
  if (confirmed && notice.paymentStatus === 'cash_due') paymentInstruction = 'Pagá en efectivo en la cancha.';
  if (confirmed && notice.paymentStatus === 'online_paid') paymentInstruction = 'Pago online confirmado.';
  const details = [
    { label: 'Club', value: notice.clubName },
    { label: 'Cancha', value: notice.resourceName },
    { label: 'Fecha y hora', value: bookingTime },
  ];
  const summary = details.map(({ label, value }) => `${label}: ${value}`).join('\n');
  const text = [
    `${title}.`,
    `${summary}\nCódigo de turno: ${notice.bookingCode}`,
    paymentInstruction,
    `Consultá el turno con tu enlace privado:\n${managementUrl}\n`,
  ].filter(Boolean).join('\n\n');

  return {
    from: options.from,
    to: { address: notice.recipientEmail, name: '' },
    subject: `${confirmed ? 'Turno confirmado' : 'Turno cancelado'} · ${notice.bookingCode}`,
    text,
    html: renderBookingNoticeHtml({ title, details, bookingCode: notice.bookingCode, paymentInstruction, managementUrl }),
    attachments: [{
      filename: 'passevent.png', contentType: 'image/png', contentDisposition: 'inline',
      cid: bookingNoticeLogoCid, content: await readFile(logoPath),
    }],
    date: notice.createdAt,
    messageId: `<${notice.id}@passevent-shift.invalid>`,
  };
}

async function writePreview(directory: string, id: string, message: Buffer): Promise<void> {
  await mkdir(directory, { recursive: true });
  const destination = join(directory, `${id}.eml`);
  const temporary = join(directory, `.${id}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, message, { flag: 'wx', mode: 0o600 });
    // Expose only complete messages and leave an existing preview untouched on retry.
    await link(temporary, destination);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  } finally {
    await rm(temporary, { force: true }).catch(() => undefined);
  }
}

export function createDelivery(configuration: DeliveryConfiguration): {
  channel: NoticeChannel;
  send: (notice: OutgoingNotice) => Promise<void>;
} {
  if (configuration.channel === 'preview') {
    const transport = nodemailer.createTransport({ streamTransport: true, buffer: true,
      disableFileAccess: true, disableUrlAccess: true });
    return {
      channel: 'preview',
      async send(notice) {
        const { message } = await transport.sendMail(await noticeMessage(notice, configuration));
        if (!Buffer.isBuffer(message)) throw new Error('El transporte local no devolvió un email.');
        await writePreview(configuration.directory, notice.id, message);
      },
    };
  }

  const transport = nodemailer.createTransport(configuration.smtp);
  return {
    channel: 'smtp',
    async send(notice) {
      const info = await transport.sendMail(await noticeMessage(notice, configuration));
      if (info.accepted.length !== 1) throw new Error('El servidor SMTP no aceptó el destinatario.');
    },
  };
}
