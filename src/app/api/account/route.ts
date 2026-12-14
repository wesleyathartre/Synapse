import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { getSession, clearSessionCookie } from '@/lib/auth';
import { audit, getClientIp, getUserAgent } from '@/lib/audit';

// Perfil da conta + dados da empresa + status de consentimento (LGPD)
export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });

  const [user, organization] = await Promise.all([
    prisma.user.findUnique({
      where: { id: session.id },
      select: {
        id: true, name: true, email: true, phone: true, role: true,
        acceptedTermsAt: true, termsVersion: true, marketingConsent: true,
        lastLoginAt: true, createdAt: true,
      },
    }),
    prisma.organization.findUnique({
      where: { id: session.orgId },
      select: { id: true, name: true, segment: true },
    }),
  ]);
  return NextResponse.json({ user, organization });
}

// Atualiza dados do perfil, nome da empresa (só ADMIN) e consentimento de marketing (opt-in/opt-out LGPD)
export async function PATCH(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const data: any = {};
  if (typeof body.name === 'string' && body.name.trim().length >= 2) data.name = body.name.trim();
  if (typeof body.phone === 'string') data.phone = body.phone.trim() || null;

  if (typeof body.marketingConsent === 'boolean') {
    data.marketingConsent = body.marketingConsent;
    await prisma.consentLog.create({
      data: {
        userId: session.id,
        type: 'MARKETING',
        granted: body.marketingConsent,
        version: 'update',
        ip: getClientIp(req),
        userAgent: getUserAgent(req),
      },
    });
  }

  let orgName: string | undefined;
  if (typeof body.orgName === 'string') {
    if (session.role !== 'ADMIN' && session.role !== 'OWNER') {
      return NextResponse.json({ error: 'Apenas administradores podem alterar o nome da empresa.' }, { status: 403 });
    }
    const cleanedOrg = body.orgName.trim().slice(0, 80);
    if (cleanedOrg.length < 2) {
      return NextResponse.json({ error: 'Informe um nome válido para a empresa (mín. 2 caracteres).' }, { status: 400 });
    }
    const updatedOrg = await prisma.organization.update({
      where: { id: session.orgId },
      data: { name: cleanedOrg },
      select: { name: true },
    });
    orgName = updatedOrg.name;
  }

  const user = Object.keys(data).length > 0
    ? await prisma.user.update({ where: { id: session.id }, data })
    : await prisma.user.findUnique({ where: { id: session.id } });

  return NextResponse.json({
    ok: true,
    user: user ? { name: user.name, phone: user.phone, marketingConsent: user.marketingConsent } : null,
    orgName,
  });
}

// LGPD — Direito ao esquecimento: apaga a conta e todos os dados vinculados.
// Exige a senha para confirmar a identidade.
export async function DELETE(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });

  const { password } = await req.json().catch(() => ({}));
  const user = await prisma.user.findUnique({ where: { id: session.id } });
  if (!user || !password || !(await bcrypt.compare(password, user.password))) {
    return NextResponse.json({ error: 'Senha incorreta' }, { status: 400 });
  }

  const uid = session.id;
  // Remove dependências antes do usuário
  await prisma.$transaction([
    prisma.activity.deleteMany({ where: { ownerId: uid } }),
    prisma.policy.deleteMany({ where: { ownerId: uid } }),
    prisma.deal.deleteMany({ where: { ownerId: uid } }),
    prisma.client.deleteMany({ where: { ownerId: uid } }),
    prisma.lead.deleteMany({ where: { ownerId: uid } }),
    prisma.consentLog.deleteMany({ where: { userId: uid } }),
    prisma.user.delete({ where: { id: uid } }),
  ]);

  await audit({
    action: 'ACCOUNT_DELETE',
    email: user.email,
    ip: getClientIp(req),
    userAgent: getUserAgent(req),
  });

  clearSessionCookie();
  return NextResponse.json({ ok: true });
}
