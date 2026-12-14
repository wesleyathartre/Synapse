import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { verifyPasswordResetToken } from '@/lib/auth';
import { resetPasswordSchema, firstError } from '@/lib/validation';
import { rateLimit } from '@/lib/rate-limit';
import { audit, getClientIp, getUserAgent } from '@/lib/audit';

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  const userAgent = getUserAgent(req);

  const rl = rateLimit(`reset:${ip}`, 10, 15 * 60 * 1000);
  if (!rl.ok) {
    return NextResponse.json(
      { error: 'Muitas tentativas. Aguarde alguns minutos.' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } },
    );
  }

  const parsed = resetPasswordSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: firstError(parsed.error) }, { status: 400 });
  }
  const { token, newPassword } = parsed.data;

  const verified = await verifyPasswordResetToken(token);
  if (!verified) {
    return NextResponse.json({ error: 'Link inválido ou expirado. Solicite um novo.' }, { status: 400 });
  }

  const user = await prisma.user.findUnique({
    where: { id: verified.userId },
    select: { id: true, email: true, password: true, active: true },
  });

  if (!user || !user.active || user.password.slice(-12) !== verified.fp) {
    return NextResponse.json(
      { error: 'Este link já foi utilizado ou não é mais válido. Solicite um novo.' },
      { status: 400 },
    );
  }

  const passwordHash = await bcrypt.hash(newPassword, 12);
  await prisma.user.update({
    where: { id: user.id },
    data: { password: passwordHash },
  });

  await audit({
    action: 'PASSWORD_RESET_SUCCESS',
    userId: user.id,
    email: user.email,
    ip,
    userAgent,
  });

  return NextResponse.json({ ok: true });
}
