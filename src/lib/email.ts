import nodemailer from "nodemailer";

const GMAIL_USER = process.env.GMAIL_USER || "";
const GMAIL_APP_PASSWORD = process.env.GMAIL_APP_PASSWORD || process.env.SMTP_PASS || "";

/**
 * Creates the Nodemailer transport for Gmail
 */
function getTransporter() {
  if (!GMAIL_APP_PASSWORD) {
    return null;
  }

  return nodemailer.createTransport({
    service: "gmail",
    auth: {
      user: GMAIL_USER,
      pass: GMAIL_APP_PASSWORD.replace(/\s+/g, ""), // strip any spaces from Google App Password
    },
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 6000,
    dnsTimeout: 3000,
  });
}

/** Strict HTML entity escaping for every user-supplied value interpolated into email HTML. */
export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Reusable SMTP sender (keeps Gmail timeouts bounded so serverless ticks never hang).
 */
export async function sendEmail(input: {
  to: string;
  subject: string;
  text: string;
  html: string;
  timeoutMs?: number;
}): Promise<{ sent: boolean; reason?: string }> {
  const transporter = getTransporter();
  if (!transporter || !GMAIL_USER) {
    return { sent: false, reason: "Email sender is not configured (GMAIL_USER / GMAIL_APP_PASSWORD)." };
  }

  const timeoutMs = input.timeoutMs ?? 6000;
  try {
    const sendPromise = transporter.sendMail({
      from: `"CampusFleet Institutional Transit" <${GMAIL_USER}>`,
      to: input.to,
      subject: input.subject,
      text: input.text,
      html: input.html,
    });

    const timeoutPromise = new Promise<{ sent: boolean; reason: string }>((resolve) =>
      setTimeout(() => resolve({ sent: false, reason: `SMTP connection timed out after ${Math.round(timeoutMs / 1000)} seconds` }), timeoutMs)
    );

    return await Promise.race([
      sendPromise.then(() => ({ sent: true })),
      timeoutPromise,
    ]);
  } catch (err: any) {
    console.error("Nodemailer send error:", err?.message || err);
    return { sent: false, reason: err?.message || "SMTP send error" };
  }
}

export type InterCampusEmailTemplate = "IC_INVITE" | "IC_REMINDER" | "IC_FINAL_BUS" | "IC_CANCELLED" | "IC_REMOVED";

export interface InterCampusEmailPayload {
  recipientName?: string | null;
  title: string;
  originCampusName: string;
  destinationCampusName: string;
  tripDateLabel: string;
  departureTimeLabel: string;
  returnDateLabel?: string | null;
  returnTimeLabel?: string | null;
  cutoffLabel?: string | null;
  busLabel?: string | null;
  overrideSummary?: string | null;
  reason?: string | null;
  /** Strictly "/portal" (students) or "/teacher/commute" (teachers). */
  portalPath?: "/portal" | "/teacher/commute" | null;
}

/**
 * Renders branded, strictly escaped HTML + plain-text emails for inter-campus trips.
 * Transit isolation rule: never accepts or includes raw trip_id or trip_code.
 */
export function renderInterCampusEmail(
  template: InterCampusEmailTemplate,
  payload: InterCampusEmailPayload,
  actionUrl?: string | null
): { subject: string; text: string; html: string } {
  const name = escapeHtml(payload.recipientName || "Commuter");
  const title = escapeHtml(payload.title);
  const routeText = `${payload.originCampusName} → ${payload.destinationCampusName}`;
  const routeHtml = escapeHtml(routeText);
  const tripDateHtml = escapeHtml(payload.tripDateLabel);
  const depHtml = escapeHtml(payload.departureTimeLabel);
  const retLineText = payload.returnDateLabel
    ? `Return: ${payload.returnDateLabel}${payload.returnTimeLabel ? ` at ${payload.returnTimeLabel}` : ""}`
    : null;
  const retLineHtml = payload.returnDateLabel
    ? `<tr><td style="padding:6px 0;color:#64748b;font-size:13px;">Return</td><td style="padding:6px 0;color:#0f172a;font-size:13px;font-weight:600;text-align:right;">${escapeHtml(payload.returnDateLabel)}${payload.returnTimeLabel ? ` at ${escapeHtml(payload.returnTimeLabel)}` : ""}</td></tr>`
    : "";
  const busLineHtml = payload.busLabel
    ? `<tr><td style="padding:6px 0;color:#64748b;font-size:13px;">Assigned bus</td><td style="padding:6px 0;color:#0f172a;font-size:13px;font-weight:700;text-align:right;">${escapeHtml(payload.busLabel)}</td></tr>`
    : "";
  const cutoffHtml = payload.cutoffLabel
    ? `<p style="margin:14px 0 0;padding:10px 12px;border-radius:10px;background:#fef3c7;color:#92400e;font-size:13px;line-height:1.4;"><strong>Respond by:</strong> ${escapeHtml(payload.cutoffLabel)}. Your regular daily bus stays unchanged unless you accept.</p>`
    : "";
  const overrideHtml = payload.overrideSummary
    ? `<p style="margin:12px 0 0;color:#475569;font-size:13px;line-height:1.45;">${escapeHtml(payload.overrideSummary)}</p>`
    : "";

  const safeActionUrl = actionUrl && /^https?:\/\//i.test(actionUrl) ? escapeHtml(actionUrl) : null;

  let badge = "Inter-Campus Shuttle";
  let heading = payload.title;
  let intro = "";
  let subject = `Inter-campus shuttle: ${payload.title}`;
  let ctaLabel = "Review & respond";

  if (template === "IC_INVITE") {
    badge = "Trip Invitation";
    heading = "Congratulations — you're invited!";
    intro = `You have been assigned to an inter-campus trip: ${payload.title}. Please confirm whether you will travel before the cutoff deadline so we can finalize the best bus.`;
    subject = `You're invited: ${payload.title} (${payload.tripDateLabel})`;
    ctaLabel = "Review & Accept / Decline";
  } else if (template === "IC_REMINDER") {
    badge = "Action Needed";
    heading = "Please confirm your inter-campus seat";
    intro = `A quick reminder to accept or decline your seat for ${payload.title} before the cutoff deadline.`;
    subject = `Reminder: confirm ${payload.title} before cutoff`;
    ctaLabel = "Accept or Decline now";
  } else if (template === "IC_FINAL_BUS") {
    badge = "Confirmed";
    heading = "Your inter-campus bus is confirmed";
    intro = `The final boarding chart is locked for ${payload.title}. Here are your confirmed bus details.`;
    subject = `Confirmed: ${payload.busLabel || "Bus"} for ${payload.title}`;
    ctaLabel = "Open My Commute";
  } else if (template === "IC_REMOVED") {
    badge = "Seat Removed";
    heading = "We regret to inform you";
    intro = `We regret to inform you that your seat on ${payload.title} (${payload.tripDateLabel} at ${payload.departureTimeLabel}) has been removed by Transport Administration.${payload.reason ? ` Reason: ${payload.reason}.` : ""} Any eligible regular daily rides whose booking cutoff hasn't passed have been restored.`;
    subject = `Update: removed from ${payload.title} (${payload.tripDateLabel})`;
    ctaLabel = "Open My Commute";
  } else {
    badge = "Trip Cancelled";
    heading = "Inter-campus trip cancelled";
    intro = `${payload.title} (${payload.tripDateLabel}) has been cancelled.${payload.reason ? ` Reason: ${payload.reason}.` : ""} Any eligible regular daily rides have been restored.`;
    subject = `Cancelled: ${payload.title} (${payload.tripDateLabel})`;
    ctaLabel = "Open My Commute";
  }

  const buttonHtml = safeActionUrl
    ? `<div style="margin:22px 0 6px;text-align:center;">
         <a href="${safeActionUrl}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 22px;border-radius:12px;">${escapeHtml(ctaLabel)}</a>
       </div>
       <p style="margin:8px 0 0;font-size:12px;color:#64748b;text-align:center;">You can also respond anytime inside CampusFleet → My Commute.</p>`
    : "";

  const html = `<!DOCTYPE html>
<html>
  <head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
  <body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;background:#f8fafc;color:#0f172a;padding:24px;margin:0;">
    <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:28px;">
      <span style="display:inline-block;background:#eef2ff;color:#4338ca;font-weight:700;font-size:11px;text-transform:uppercase;letter-spacing:.08em;padding:4px 10px;border-radius:9999px;">${escapeHtml(badge)}</span>
      <h1 style="font-size:20px;font-weight:800;margin:14px 0 8px;color:#0f172a;">${escapeHtml(heading)}</h1>
      <p style="font-size:14px;color:#334155;line-height:1.55;margin:0 0 18px;">Hi ${name},<br><br>${escapeHtml(intro)}</p>
      <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:14px 16px;">
        <table style="width:100%;border-collapse:collapse;">
          <tr><td style="padding:6px 0;color:#64748b;font-size:13px;">Trip</td><td style="padding:6px 0;color:#0f172a;font-size:13px;font-weight:700;text-align:right;">${title}</td></tr>
          <tr><td style="padding:6px 0;color:#64748b;font-size:13px;">Route</td><td style="padding:6px 0;color:#0f172a;font-size:13px;font-weight:600;text-align:right;">${routeHtml}</td></tr>
          <tr><td style="padding:6px 0;color:#64748b;font-size:13px;">Departure</td><td style="padding:6px 0;color:#0f172a;font-size:13px;font-weight:600;text-align:right;">${tripDateHtml} at ${depHtml}</td></tr>
          ${retLineHtml}
          ${busLineHtml}
        </table>
      </div>
      ${cutoffHtml}
      ${overrideHtml}
      ${buttonHtml}
      <p style="margin:22px 0 0;padding-top:14px;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;line-height:1.5;text-align:center;">
        CampusFleet Institutional Transit · Automated message. Do not forward your personal link.
      </p>
    </div>
  </body>
</html>`;

  const textParts = [
    `Hi ${payload.recipientName || "Commuter"},`,
    "",
    intro,
    "",
    `Route: ${routeText}`,
    `Departure: ${payload.tripDateLabel} at ${payload.departureTimeLabel}`,
    retLineText || "",
    payload.busLabel ? `Bus: ${payload.busLabel}` : "",
    payload.cutoffLabel ? `Respond by: ${payload.cutoffLabel}` : "",
    payload.overrideSummary || "",
    actionUrl ? `\nOpen link: ${actionUrl}` : "",
  ].filter(Boolean);

  return { subject, text: textParts.join("\n"), html };
}

/**
 * Send 6-digit OTP verification email to student/staff commuter
 */
export async function sendOtpEmail(to: string, code: string): Promise<{ sent: boolean; reason?: string }> {
  const html = `
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8">
        <style>
          body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #0b0f17; color: #f1f5f9; padding: 24px; margin: 0; }
          .card { max-width: 480px; margin: 0 auto; background: #131926; border: 1px solid #1e293b; border-radius: 16px; padding: 32px; box-shadow: 0 20px 25px -5px rgba(0,0,0,0.5); }
          .header { text-align: center; margin-bottom: 24px; }
          .badge { display: inline-block; background: #2563eb; color: #ffffff; font-weight: 700; font-size: 11px; text-transform: uppercase; letter-spacing: 0.1em; padding: 4px 10px; border-radius: 9999px; margin-bottom: 12px; }
          .title { font-size: 20px; font-weight: 800; color: #ffffff; margin: 0 0 8px 0; }
          .desc { font-size: 13px; color: #94a3b8; margin: 0 0 24px 0; line-height: 1.5; }
          .code-box { background: #0f172a; border: 2px dashed #3b82f6; border-radius: 12px; padding: 18px; text-align: center; margin-bottom: 24px; }
          .otp-code { font-size: 34px; font-weight: 900; letter-spacing: 8px; color: #60a5fa; font-family: monospace; }
          .expiry { font-size: 12px; color: #64748b; margin-top: 6px; }
          .footer { font-size: 11px; color: #475569; text-align: center; border-top: 1px solid #1e293b; padding-top: 16px; line-height: 1.5; }
        </style>
      </head>
      <body>
        <div class="card">
          <div class="header">
            <span class="badge">CampusFleet Transit Auth</span>
            <h1 class="title">Institutional Verification Code</h1>
            <p class="desc">Enter this one-time security code to authenticate your institutional commuter session. Valid for 10 minutes.</p>
          </div>
          <div class="code-box">
            <div class="otp-code">${escapeHtml(code)}</div>
            <div class="expiry">Expires in 10 minutes • Do not share this code</div>
          </div>
          <div class="footer">
            Graphic Era Hill University CampusFleet Automated Transit Gateway.<br>
            Sent from ${escapeHtml(GMAIL_USER)} • If you did not request this, please ignore this email.
          </div>
        </div>
      </body>
    </html>
  `;

  return sendEmail({
    to,
    subject: `Your CampusFleet Login Verification Code: ${code}`,
    text: `Your CampusFleet login verification code is: ${code}. Valid for 10 minutes.`,
    html,
  });
}
