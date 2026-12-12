import nodemailer from 'nodemailer';
import { env } from '../config/env';

/**
 * SMTP transporter — ใช้อีเมลโดเมนตัวเองบน Host Atom
 * port 587 + secure:false = STARTTLS, port 465 + secure:true = SSL
 */
export const transporter = nodemailer.createTransport({
  host: env.SMTP_HOST,
  port: env.SMTP_PORT,
  secure: env.SMTP_SECURE,
  auth:
    env.EMAIL_USER && env.EMAIL_PASS
      ? { user: env.EMAIL_USER, pass: env.EMAIL_PASS }
      : undefined,
});

/** ข้อความล้วน (ขึ้นบรรทัดด้วย \n) ในกรอบอีเมล v2 — อีเมลบัญชี: เปิดใช้งาน/สลิปไม่ผ่าน/มีคนทดลอง
 *  content วางลง HTML ตรงๆ → ข้อความที่ผู้ใช้พิมพ์ต้อง escape มาก่อน */
export function renderEmail(content: string, heading = 'แจ้งเตือนงานเลี้ยงปู'): string {
  return renderEmailHtml(
    `<p style="color: #463A30; font-size: 16px; line-height: 1.7; white-space: pre-line; margin: 0;">${content}</p>`,
    heading,
    'ส่งอัตโนมัติจากทองหลางฟาร์ม',
  );
}

export interface SendMailInput {
  to?: string; // ถ้าไม่ระบุ ใช้ MAIL_TO จาก env
  subject?: string;
  content: string; // ข้อความ จะถูกครอบด้วย template ให้
  heading?: string;
}

/** ส่งอีเมลแจ้งเตือน 1 ฉบับ */
export async function sendNotificationEmail(input: SendMailInput) {
  const to = input.to ?? env.MAIL_TO;
  if (!to) throw new Error('ไม่ได้กำหนดปลายทางอีเมล (ตั้ง MAIL_TO ใน .env)');

  return transporter.sendMail({
    from: env.MAIL_FROM ?? env.EMAIL_USER,
    to,
    subject: input.subject ?? 'แจ้งเตือนจากทองหลางฟาร์ม',
    html: renderEmail(input.content, input.heading),
  });
}

/** escape ข้อความที่ผู้ใช้พิมพ์เอง ก่อนใส่ลง HTML ของอีเมล */
export const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** กรอบอีเมล v2 (สีทองหลางฟาร์มเหมือนหน้าเว็บธีมสว่าง: พื้น #E7E0D8 · หัวครีม #FFE4C1 · ตัวน้ำตาล) — innerHtml ต้อง escape ข้อความผู้ใช้มาแล้ว */
export function renderEmailHtml(innerHtml: string, heading: string, footer = 'ส่งอัตโนมัติจากทองหลางฟาร์ม · ตั้งเวลาส่ง/ปิดอีเมลได้ที่เมนูบัญชี &amp; การแจ้งเตือน'): string {
  return `
  <div style="font-family: Kanit, Tahoma, 'Segoe UI', sans-serif; max-width: 600px; margin: 0 auto; padding: 16px; background-color: #E7E0D8;">
    <div style="background-color: #ffffff; padding: 24px; border-radius: 14px; border: 1px solid #D2C6B9;">
      <div style="text-align: center; margin-bottom: 18px; padding: 14px 12px; border-radius: 12px; background-color: #FFE4C1;">
        <div style="font-size: 30px;">🦀</div>
        <h1 style="color: #432D1D; margin: 4px 0 0; font-size: 22px;">${escapeHtml(heading)}</h1>
      </div>
      ${innerHtml}
      <div style="margin-top: 24px; padding-top: 14px; border-top: 1px solid #E7E0D8; text-align: center; color: #8C7764; font-size: 12px;">
        ${footer}
      </div>
    </div>
  </div>`;
}

/** ส่งอีเมล HTML ที่ประกอบเองแล้ว (สรุปงานค้าง) */
export async function sendHtmlEmail(input: { to: string; subject: string; heading: string; html: string; footer?: string }) {
  return transporter.sendMail({
    from: env.MAIL_FROM ?? env.EMAIL_USER,
    to: input.to,
    subject: input.subject,
    html: renderEmailHtml(input.html, input.heading, input.footer ? escapeHtml(input.footer) : undefined),
  });
}

/** ตรวจว่าเชื่อมต่อ SMTP ได้ไหม (ใช้ตอน startup / debug) */
export async function verifyMailer(): Promise<boolean> {
  try {
    await transporter.verify();
    return true;
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('SMTP verify failed:', err);
    return false;
  }
}
