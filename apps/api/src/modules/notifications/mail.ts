import { randomUUID } from 'node:crypto';
import { link, mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import nodemailer from 'nodemailer';
import type SMTPTransport from 'nodemailer/lib/smtp-transport/index.js';
import { config } from '../../config.js';
import { bookingManagementPath } from '../booking-access/token.js';
import type { NoticeChannel, NoticeKind } from './outbox.js';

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

export function readDeliveryConfiguration(): DeliveryConfiguration | undefined {
  const origin = config.appOrigin ?? (config.production ? undefined : 'http://localhost:5173');
  if (!origin || (!origin.startsWith('https://') && (config.production || !origin.startsWith('http://')))) return undefined;

  const smtpUrl = process.env.SMTP_URL?.trim();
  const from = process.env.MAIL_FROM?.trim();
  if (!smtpUrl) {
    if (config.production) return undefined;
    return {
      channel: 'preview', origin, from: from || 'PassEvent Shift <turnos@passevent-shift.invalid>',
      directory: resolve(process.env.MAIL_PREVIEW_DIR?.trim() || '.local/mail'),
    };
  }
  if (!from) return undefined;

  try {
    const url = new URL(smtpUrl);
    if (!url.hostname || !['smtp:', 'smtps:'].includes(url.protocol)) return undefined;
    const secure = url.protocol === 'smtps:';
    return {
      channel: 'smtp', from, origin,
      smtp: {
        host: url.hostname,
        port: Number(url.port) || (secure ? 465 : 587),
        secure,
        requireTLS: !secure,
        auth: url.username ? { user: decodeURIComponent(url.username), pass: decodeURIComponent(url.password) } : undefined,
        dnsTimeout: 10_000,
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 30_000,
        disableFileAccess: true,
        disableUrlAccess: true,
      },
    };
  } catch {
    return undefined;
  }
}

function noticeMessage(notice: OutgoingNotice, options: DeliveryBase) {
  const bookingTime = new Intl.DateTimeFormat('es-AR', {
    timeZone: notice.timeZone, dateStyle: 'full', timeStyle: 'short', hourCycle: 'h23',
  }).format(notice.startsAt);
  const managementUrl = new URL(bookingManagementPath(notice.bookingId), options.origin).href;
  const confirmed = notice.kind === 'confirmed';
  const action = confirmed ? 'Tu turno está confirmado.' : 'Tu turno fue cancelado.';
  const paymentInstruction = confirmed && notice.paymentStatus === 'cash_due' ? '\n\nPagá en efectivo en la cancha.' : '';
  const summary = [
    `Club: ${notice.clubName}`,
    `Cancha: ${notice.resourceName}`,
    `Fecha y hora: ${bookingTime}`,
    `Código de turno: ${notice.bookingCode}`,
  ].join('\n');

  return {
    from: options.from,
    to: { address: notice.recipientEmail, name: '' },
    subject: `${confirmed ? 'Turno confirmado' : 'Turno cancelado'} · ${notice.bookingCode}`,
    text: `${action}\n\n${summary}${paymentInstruction}\n\nConsultá el turno con tu enlace privado:\n${managementUrl}\n`,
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
        const { message } = await transport.sendMail(noticeMessage(notice, configuration));
        if (!Buffer.isBuffer(message)) throw new Error('El transporte local no devolvió un email.');
        await writePreview(configuration.directory, notice.id, message);
      },
    };
  }

  const transport = nodemailer.createTransport(configuration.smtp);
  return {
    channel: 'smtp',
    async send(notice) {
      const info = await transport.sendMail(noticeMessage(notice, configuration));
      if (info.accepted.length !== 1) throw new Error('El servidor SMTP no aceptó el destinatario.');
    },
  };
}
