export const bookingNoticeLogoCid = 'passevent-logo@passevent-shift.invalid';

const colors = {
  header: '#09090b',
  darkLine: '#3f3f46',
  accent: '#fb7185',
  background: '#fafafa',
  surface: '#ffffff',
  ink: '#18181b',
  muted: '#52525b',
  line: '#d4d4d8',
  soft: '#fff1f2',
  primary: '#e11d48',
  primaryHover: '#be123c',
};

function escapeHtml(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

export function renderBookingNoticeHtml({ title, details, bookingCode, paymentInstruction, managementUrl }: {
  title: string;
  details: { label: string; value: string }[];
  bookingCode: string;
  paymentInstruction: string;
  managementUrl: string;
}) {
  const summary = details.map(({ label, value }) => `
    <p style="margin:0 0 12px;font-size:16px;line-height:1.45;overflow-wrap:anywhere;">
      <span style="color:${colors.muted};font-size:13px;">${escapeHtml(label)}</span><br>
      <strong style="color:${colors.ink};">${escapeHtml(value)}</strong>
    </p>`).join('');

  return `<!doctype html>
<html lang="es-AR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)} | PassEvent Shift</title>
</head>
<body style="margin:0;padding:0;background-color:${colors.background};color:${colors.ink};font-family:Arial,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="${colors.background}">
    <tr><td align="center" style="padding:24px 12px;">
      <!--[if mso]><table role="presentation" width="560" cellspacing="0" cellpadding="0"><tr><td><![endif]-->
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="${colors.surface}"
        style="max-width:560px;border:1px solid ${colors.line};border-radius:10px;">
        <tr><td bgcolor="${colors.header}" style="padding:17px 23px;border-radius:9px 9px 0 0;border-bottom:3px solid ${colors.accent};">
          <table role="presentation" cellspacing="0" cellpadding="0">
            <tr>
              <td style="padding-right:11px;border-right:1px solid ${colors.darkLine};color:${colors.accent};font-size:16px;font-weight:bold;letter-spacing:1px;">SHIFT</td>
              <td style="padding-left:11px;color:${colors.surface};font-size:16px;font-weight:bold;">
                <img src="cid:${bookingNoticeLogoCid}" width="160" height="18" alt="PassEvent"
                  style="display:block;width:160px;height:18px;border:0;color:${colors.surface};">
              </td>
            </tr>
          </table>
        </td></tr>
        <tr><td style="padding:24px 23px 12px;">
          <h1 style="margin:0 0 20px;color:${colors.header};font-family:'Arial Narrow',Arial,sans-serif;font-size:30px;line-height:1.12;font-weight:bold;">${escapeHtml(title)}</h1>
          ${summary}
        </td></tr>
        <tr><td bgcolor="${colors.soft}" style="padding:14px 23px;border-top:1px dashed ${colors.line};border-bottom:1px dashed ${colors.line};">
          <p style="margin:0;color:${colors.primaryHover};font-size:13px;font-weight:bold;">Código de turno</p>
          <p style="margin:5px 0 0;color:${colors.primaryHover};font-family:'Courier New',monospace;font-size:18px;font-weight:bold;line-height:1.4;overflow-wrap:anywhere;">${escapeHtml(bookingCode)}</p>
        </td></tr>
        <tr><td style="padding:20px 23px 24px;">
          ${paymentInstruction ? `<p style="margin:0 0 14px;font-size:16px;line-height:1.45;">${escapeHtml(paymentInstruction)}</p>` : ''}
          <table role="presentation" cellspacing="0" cellpadding="0">
            <tr><td bgcolor="${colors.primary}" style="border-radius:6px;mso-padding-alt:12px 18px;">
              <a href="${escapeHtml(managementUrl)}" style="display:inline-block;padding:12px 18px;color:${colors.surface};font-size:16px;font-weight:bold;line-height:20px;text-decoration:none;mso-padding-alt:0;">Ver mi turno</a>
            </td></tr>
          </table>
          <p style="margin:10px 0 0;color:${colors.muted};font-size:13px;line-height:1.45;">El enlace a tu turno es privado.</p>
        </td></tr>
      </table>
      <!--[if mso]></td></tr></table><![endif]-->
    </td></tr>
  </table>
</body>
</html>`;
}
