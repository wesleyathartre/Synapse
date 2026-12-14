import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { signPasswordResetToken } from '@/lib/auth';
import { forgotPasswordSchema, firstError } from '@/lib/validation';
import { rateLimit } from '@/lib/rate-limit';
import { audit, getClientIp, getUserAgent } from '@/lib/audit';
import { sendEmail } from '@/lib/email';

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  const userAgent = getUserAgent(req);

  const rlIp = rateLimit(`forgot-ip:${ip}`, 10, 15 * 60 * 1000);
  if (!rlIp.ok) {
    return NextResponse.json(
      { error: 'Muitas tentativas. Aguarde alguns minutos e tente novamente.' },
      { status: 429, headers: { 'Retry-After': String(rlIp.retryAfterSec) } },
    );
  }

  const parsed = forgotPasswordSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: firstError(parsed.error) }, { status: 400 });
  }
  const { email } = parsed.data;

  const rlEmail = rateLimit(`forgot-email:${email}`, 3, 15 * 60 * 1000);
  if (!rlEmail.ok) {
    return NextResponse.json(
      { error: 'Já enviamos um pedido recente para este e-mail. Aguarde alguns minutos.' },
      { status: 429, headers: { 'Retry-After': String(rlEmail.retryAfterSec) } },
    );
  }

  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, orgId: true, name: true, email: true, password: true, active: true },
  });

  if (user && user.active) {
    const token = await signPasswordResetToken(user.id, user.password);
    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin;
    const resetUrl = `${baseUrl.replace(/\/$/, '')}/redefinir-senha?token=${encodeURIComponent(token)}`;

    const html = `
      <div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;color:#0f172a">
        <h2 style="margin:0 0 12px">Redefinir senha — Synapse CRM</h2>
        <p style="font-size:14px;line-height:1.5;color:#334155">
          Olá, <b>${user.name}</b>. Recebemos um pedido para redefinir a senha da sua conta.
        </p>
        <p style="margin:24px 0">
          <a href="${resetUrl}" style="display:inline-block;background:#2451eb;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:600;font-size:14px">
            Criar nova senha
          </a>
        </p>
        <p style="font-size:12px;color:#64748b;line-height:1.5">
          Este link expira em 30 minutos e só pode ser usado uma vez. Se você não pediu a alteração, ignore este e-mail.
        </p>
      </div>`;

    await sendEmail({
      to: user.email,
      subject: 'Redefinição de senha — Synapse CRM',
      html,
      text: `Olá, ${user.name}. Acesse o link para redefinir sua senha (válido por 30 minutos): ${resetUrl}`,
    });

    await audit({
      action: 'PASSWORD_RESET_REQUEST',
      userId: user.id,
      email: user.email,
      ip,
      userAgent,
    });
  }

  return NextResponse.json({
    ok: true,
    message: 'Se o e-mail estiver cadastrado, enviaremos um link temporário para redefinir sua senha.',
  });
}
