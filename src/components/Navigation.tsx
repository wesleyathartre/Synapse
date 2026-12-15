'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuth, useSegment } from '@/contexts/AuthContext';
import { initials, cx } from '@/lib/format';
import { canAccessKey, moduleKeyForPath } from '@/lib/permissions';
import {
  LayoutDashboard,
  KanbanSquare,
  UserPlus,
  Users,
  FileText,
  CheckSquare,
  LogOut,
  Package,
  Receipt,
  Upload,
  Bot,
  UserCog,
  Sparkles,
  Globe,
  Wallet,
  ShieldCheck,
  ShieldAlert,
  Building2,
  Wrench,
  Tag,
  Truck,
  Boxes,
  Home,
  CalendarDays,
} from 'lucide-react';

export const NAV = [
  { href: '/',           label: 'Dashboard',  icon: LayoutDashboard },
  { href: '/assistente', label: 'Assistente', icon: Sparkles },
  { href: '/leads',      label: 'Leads',      icon: UserPlus },
  { href: '/clientes',   label: 'Clientes',   icon: Users },
  { href: '/funil',      label: 'Funil',      icon: KanbanSquare },
  { href: '/apolices',   label: 'Apólices',   icon: FileText },
  { href: '/imoveis',    label: 'Imóveis',    icon: Home },
  { href: '/visitas',    label: 'Visitas',    icon: CalendarDays },
  { href: '/estoque',    label: 'Estoque',    icon: Boxes },
  { href: '/logistica',  label: 'Logística',  icon: Truck },
  { href: '/sinistros',  label: 'Sinistros',  icon: ShieldAlert },
  { href: '/boletos',    label: 'Boletos',    icon: Receipt },
  { href: '/financeiro', label: 'Financeiro', icon: Wallet },
  { href: '/tarefas',    label: 'Tarefas',    icon: CheckSquare },
];

// Itens visíveis apenas para administradores
export const ADMIN_NAV = [
  { href: '/produtos',     label: 'Produtos',     icon: Package },
  { href: '/seguradoras',  label: 'Seguradoras',  icon: ShieldCheck },
  { href: '/importacao',   label: 'Importação',   icon: Upload },
  { href: '/usuarios',     label: 'Usuários',     icon: UserCog },
  { href: '/minha-pagina', label: 'Minha Página', icon: Globe },
  { href: '/sdr',          label: 'SDR',          icon: Bot },
];

// Itens visíveis apenas para o OWNER (dono da plataforma)
export const OWNER_NAV = [
  { href: '/plataforma', label: 'Plataforma', icon: Building2 },
  { href: '/planos', label: 'Planos', icon: Tag },
  { href: '/ferramentas', label: 'Ferramentas', icon: Wrench },
];

// ------- Sidebar (desktop) -------
export function Sidebar() {
  const pathname = usePathname();
  const { user, org, loading, logout } = useAuth();
  const labels = useSegment();

  const navLabel = (href: string, defaultLabel: string) => {
    if (href === '/apolices') return labels.itemPlural;
    if (href === '/seguradoras') return labels.supplierPlural;
    return defaultLabel;
  };

  // OWNER da plataforma nao usa os menus operacionais do cliente.
  // Evita flash de Apolices/Sinistros antes de /api/auth/me carregar o segmento real.
  const ready = !loading && !!user;
  const visibleNav = !ready
    ? []
    : user.role === 'OWNER'
      ? []
      : NAV.filter(
          (item) =>
            (item.href !== '/sinistros' || labels.hasClaims) &&
            (item.href !== '/estoque' || labels.code === 'INDUSTRIA_DISTRIBUIDORA') &&
            (item.href !== '/logistica' || (labels.code === 'INDUSTRIA_DISTRIBUIDORA' && !!org?.treEnabled)) &&
            (item.href !== '/imoveis' || labels.code === 'IMOBILIARIA') &&
            (item.href !== '/visitas' || labels.code === 'IMOBILIARIA') &&
            (item.href !== '/apolices' || labels.code !== 'IMOBILIARIA') &&
            (item.href !== '/boletos' || labels.code !== 'IMOBILIARIA') &&
            canAccessKey(user.role, user.permissions, moduleKeyForPath(item.href) || ''),
        );
  const visibleAdminNav = ADMIN_NAV.filter(
    (item) =>
      (item.href !== '/produtos' || labels.code !== 'IMOBILIARIA') &&
      (item.href !== '/seguradoras' || labels.code !== 'IMOBILIARIA'),
  );

  return (
    <aside className="hidden md:flex w-60 shrink-0 bg-slate-900 text-white flex-col h-full">
      <div className="px-5 py-5 flex items-center gap-2.5 border-b border-white/10">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo-mark.png" alt="Synapse CRM" className="w-9 h-9 rounded-lg shrink-0" />
        <div className="leading-tight min-w-0 flex-1">
          {ready ? (
            <>
              <p className="font-bold text-sm truncate">{org?.name || 'Synapse CRM'}</p>
              <p className="text-[11px] text-slate-400 truncate">
                {user.role === 'OWNER' ? 'Plataforma' : labels.sellerHeaderSubtitle}
              </p>
            </>
          ) : (
            <div className="space-y-1.5">
              <div className="h-3.5 w-28 bg-white/15 rounded animate-pulse" />
              <div className="h-2.5 w-20 bg-white/10 rounded animate-pulse" />
            </div>
          )}
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto py-4 px-3 space-y-1">
        {!ready && (
          <div className="space-y-2 px-1">
            {[...Array(7)].map((_, idx) => (
              <div key={idx} className="h-9 bg-white/10 rounded-lg animate-pulse" />
            ))}
          </div>
        )}
        {visibleNav.map((item) => {
          const active = pathname === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cx(
                'flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors',
                active ? 'bg-brand-600 text-white' : 'text-slate-300 hover:bg-white/10 hover:text-white',
              )}
            >
              <item.icon size={18} />
              {navLabel(item.href, item.label)}
            </Link>
          );
        })}

        {user?.role === 'ADMIN' && (
          <div className="pt-3 mt-3 border-t border-white/10">
            <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">Administração</p>
            {visibleAdminNav.map((item) => {
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cx(
                    'flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors',
                    active ? 'bg-brand-600 text-white' : 'text-slate-300 hover:bg-white/10 hover:text-white',
                  )}
                >
                  <item.icon size={18} />
                  {navLabel(item.href, item.label)}
                </Link>
              );
            })}
          </div>
        )}

        {user?.role === 'OWNER' && (
          <div className="pt-3 mt-3 border-t border-white/10">
            <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">Plataforma</p>
            {OWNER_NAV.map((item) => {
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cx(
                    'flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors',
                    active ? 'bg-brand-600 text-white' : 'text-slate-300 hover:bg-white/10 hover:text-white',
                  )}
                >
                  <item.icon size={18} />
                  {navLabel(item.href, item.label)}
                </Link>
              );
            })}
          </div>
        )}
      </nav>

      <div className="p-3 border-t border-white/10">
        <div className="flex items-center gap-3 px-2 py-2">
          <Link href="/conta" className="flex items-center gap-3 flex-1 min-w-0 rounded-lg hover:bg-white/10 px-1 py-1 -mx-1 transition-colors" title="Minha conta">
            {user ? (
              <>
                <div className="w-9 h-9 rounded-full bg-brand-600 flex items-center justify-center text-xs font-bold shrink-0">
                  {initials(user.name)}
                </div>
                <div className="flex-1 min-w-0 leading-tight">
                  <p className="text-sm font-semibold truncate">{user.name}</p>
                  <p className="text-[11px] text-slate-400 truncate">
                    {user.role === 'OWNER' ? 'Plataforma' : user.role === 'ADMIN' ? 'Administrador' : labels.sellerSingular}
                  </p>
                </div>
              </>
            ) : (
              <>
                <div className="w-9 h-9 rounded-full bg-white/10 animate-pulse shrink-0" />
                <div className="flex-1 min-w-0 space-y-1.5">
                  <div className="h-3.5 w-24 bg-white/10 rounded animate-pulse" />
                  <div className="h-2.5 w-16 bg-white/10 rounded animate-pulse" />
                </div>
              </>
            )}
          </Link>
          <button onClick={logout} title="Sair" className="p-2 text-slate-400 hover:text-red-400 transition-colors">
            <LogOut size={18} />
          </button>
        </div>
      </div>
    </aside>
  );
}

// ------- Bottom nav (mobile / app) -------
export function MobileNav() {
  const pathname = usePathname();
  const { user, org, loading } = useAuth();
  const labels = useSegment();
  const navLabel = (href: string, defaultLabel: string) => {
    if (href === '/apolices') return labels.itemPlural;
    if (href === '/seguradoras') return labels.supplierPlural;
    return defaultLabel;
  };
  const ready = !loading && !!user;
  const visibleNav = !ready
    ? []
    : user.role === 'OWNER'
      ? []
      : NAV.filter(
          (item) =>
            (item.href !== '/sinistros' || labels.hasClaims) &&
            (item.href !== '/estoque' || labels.code === 'INDUSTRIA_DISTRIBUIDORA') &&
            (item.href !== '/logistica' || (labels.code === 'INDUSTRIA_DISTRIBUIDORA' && !!org?.treEnabled)) &&
            (item.href !== '/imoveis' || labels.code === 'IMOBILIARIA') &&
            (item.href !== '/visitas' || labels.code === 'IMOBILIARIA') &&
            (item.href !== '/apolices' || labels.code !== 'IMOBILIARIA') &&
            (item.href !== '/boletos' || labels.code !== 'IMOBILIARIA') &&
            canAccessKey(user.role, user.permissions, moduleKeyForPath(item.href) || ''),
        );
  const visibleAdminNav = ADMIN_NAV.filter(
    (item) =>
      (item.href !== '/produtos' || labels.code !== 'IMOBILIARIA') &&
      (item.href !== '/seguradoras' || labels.code !== 'IMOBILIARIA'),
  );
  const items = !ready
    ? []
    : user.role === 'ADMIN'
      ? [...visibleNav, ...visibleAdminNav]
      : user.role === 'OWNER'
        ? [...visibleNav, ...OWNER_NAV]
        : visibleNav;
  return (
    <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white border-t border-slate-200 flex justify-around safe-bottom min-h-[52px]">
      {items.map((item) => {
        const active = pathname === item.href;
        return (
          <Link
            key={item.href}
            href={item.href}
            className={cx(
              'flex flex-col items-center justify-center gap-0.5 py-2 flex-1 text-[10px] font-medium transition-colors',
              active ? 'text-brand-600' : 'text-slate-400',
            )}
          >
            <item.icon size={20} />
            {navLabel(item.href, item.label)}
          </Link>
        );
      })}
    </nav>
  );
}

// ------- Topbar (mobile header) -------
export function MobileHeader() {
  const { user, org } = useAuth();
  return (
    <header className="md:hidden sticky top-0 z-30 bg-slate-900 text-white px-4 py-3 flex items-center justify-between safe-top">
      <div className="flex items-center gap-2 min-w-0">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo-mark.png" alt="Synapse CRM" className="w-7 h-7 rounded-md shrink-0" />
        <span className="font-bold text-sm truncate max-w-[190px]">{org?.name || 'Synapse CRM'}</span>
      </div>
      <Link href="/conta" title="Minha conta" className="w-8 h-8 rounded-full bg-brand-600 flex items-center justify-center text-xs font-bold">
        {user ? initials(user.name) : '•'}
      </Link>
    </header>
  );
}
