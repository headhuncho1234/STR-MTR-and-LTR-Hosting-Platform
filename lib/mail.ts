// Optional transactional email through Resend. Needs RESEND_API_KEY and MAIL_FROM (e.g. "M&M Stays <stay@yourdomain.com>").
export const mailConfigured = () => !!(process.env.RESEND_API_KEY && process.env.MAIL_FROM);
export async function sendMail(to: string, subject: string, html: string) {
  if (!mailConfigured()) return false;
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: "Bearer " + process.env.RESEND_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ from: process.env.MAIL_FROM, to, subject, html }),
    });
    return r.ok;
  } catch {
    return false;
  }
}
