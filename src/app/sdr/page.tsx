'use client';

import { useEffect, useState } from 'react';
import { Bot, Power, MessageCircle, CheckCircle2, AlertCircle, Loader2, Clock, ArrowRightLeft } from 'lucide-react';
import { Card, Badge, Button, Empty, StatCard } from '@/components/ui';
import { formatDateTime } from '@/lib/format';

interface SdrConversationItem {
  id: string;
  channel: string;
  phone: string;
  state: string;
  score: number;
  classification: string | null;
  active: boolean;
  transferredAt: string | null;
  updatedAt: string;
  lead: { id: string; name: string; status: string } | null;
}

interface SdrStatusData {
  whatsappConfigured: boolean;
  config: {
    active: boolean;
    welcomeMessage: string;
    handoffThreshold: number;
  };
  stats: {
    total: number;
    active: number;
    transferred: number;
  };
  conversations: SdrConversationItem[];
}

const CLASS_COLOR: Record<string, string> = {
  QUENTE: 'red',
  MORNO: 'amber',
  FRIO: 'sky',
  NAO_QUALIFICADO: 'slate',
};

export default function SdrPage() {
  const [data, setData] = useState<SdrStatusData | null>(null);
  const [loading, setLoading] = useState(true);
  const [toggling, setToggling] = useState(false);
  const [error, setError] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/sdr/status');
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || 'Não foi possível carregar o status do SDR.');
      } else {
        setData(json);
      }
    } catch {
      setError('Erro de conexão ao consultar o SDR.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const toggleActive = async () => {
    if (!data || toggling) return;
    setToggling(true);
    setError('');
    try {
      const res = await fetch('/api/sdr/status', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active: !data.config.active }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || 'Não foi possível atualizar o status.');
        return;
      }
      setData((prev) => (prev ? { ...prev, config: json } : prev));
    } catch {
      setError('Erro de conexão ao salvar configuração.');
    } finally {
      setToggling(false);
    }
  };

  return (
    <div className="p-5 md:p-8 max-w-5xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-brand-100 rounded-xl">
            <Bot size={26} className="text-brand-600" />
          </div>
          <div>
            <h1 className="text-2xl md:text-3xl font-bold text-slate-800">Synapse SDR</h1>
            <p className="text-slate-500 text-sm">Acompanhamento de triagem automática de contatos</p>
          </div>
        </div>

        {data && (
          <Button
            variant={data.config.active ? 'secondary' : 'primary'}
            onClick={toggleActive}
            disabled={toggling}
          >
            {toggling ? <Loader2 size={16} className="animate-spin" /> : <Power size={16} />}
            {data.config.active ? 'Pausar triagem' : 'Ativar triagem'}
          </Button>
        )}
      </div>

      {error && (
        <div className="mb-4 rounded-xl px-4 py-3 text-sm bg-red-50 border border-red-200 text-red-700 flex items-center gap-2">
          <AlertCircle size={16} /> {error}
        </div>
      )}

      {loading ? (
        <div className="py-16 flex justify-center text-slate-400">
          <Loader2 className="animate-spin" />
        </div>
      ) : data ? (
        <>
          <Card className="p-5 mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              {data.whatsappConfigured ? (
                <CheckCircle2 size={20} className="text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <Clock size={20} className="text-amber-500 shrink-0 mt-0.5" />
              )}
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <p className="font-semibold text-slate-800">Status da integração WhatsApp</p>
                  <Badge color={data.whatsappConfigured ? 'emerald' : 'amber'}>
                    {data.whatsappConfigured ? 'Canal conectado' : 'Canal não habilitado neste ambiente'}
                  </Badge>
                  <Badge color={data.config.active ? 'brand' : 'slate'}>
                    {data.config.active ? 'Triagem ativa' : 'Triagem pausada'}
                  </Badge>
                </div>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  {data.whatsappConfigured
                    ? 'O canal oficial do WhatsApp está conectado no servidor. As conversas e transferências aparecem abaixo.'
                    : 'A integração com o WhatsApp Business oficial é ativada pela equipe técnica sob demanda. Quando habilitada, os atendimentos aparecerão nesta tela.'}
                </p>
              </div>
            </div>
          </Card>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
            <StatCard
              label="Conversas registradas"
              value={data.stats.total}
              icon={<MessageCircle size={20} />}
              accent="brand"
            />
            <StatCard
              label="Em andamento"
              value={data.stats.active}
              icon={<Clock size={20} />}
              accent="amber"
            />
            <StatCard
              label="Transferidas ao atendimento"
              value={data.stats.transferred}
              icon={<ArrowRightLeft size={20} />}
              accent="emerald"
            />
          </div>

          <Card className="overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <h2 className="font-bold text-slate-800 text-sm">Histórico de triagens</h2>
              <span className="text-xs text-slate-400">Últimas {data.conversations.length} conversas</span>
            </div>

            {data.conversations.length === 0 ? (
              <Empty>Nenhuma conversa de triagem registrada até o momento.</Empty>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-slate-500 text-left text-xs uppercase tracking-wider">
                      <th className="px-4 py-3 font-semibold">Contato / Lead</th>
                      <th className="px-4 py-3 font-semibold">Canal</th>
                      <th className="px-4 py-3 font-semibold">Classificação</th>
                      <th className="px-4 py-3 font-semibold">Score</th>
                      <th className="px-4 py-3 font-semibold">Situação</th>
                      <th className="px-4 py-3 font-semibold">Atualizado em</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.conversations.map((c) => {
                      const displayPhone = c.phone.startsWith('site:') ? 'Chat do site' : c.phone;
                      return (
                        <tr key={c.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3">
                            <p className="font-semibold text-slate-800">{c.lead?.name || 'Visitante'}</p>
                            <p className="text-xs text-slate-400">{displayPhone}</p>
                          </td>
                          <td className="px-4 py-3 text-slate-600">{c.channel}</td>
                          <td className="px-4 py-3">
                            {c.classification ? (
                              <Badge color={CLASS_COLOR[c.classification] || 'slate'}>{c.classification}</Badge>
                            ) : (
                              <span className="text-xs text-slate-400">—</span>
                            )}
                          </td>
                          <td className="px-4 py-3 font-semibold text-slate-700">{c.score}</td>
                          <td className="px-4 py-3">
                            <Badge color={c.transferredAt ? 'emerald' : c.active ? 'amber' : 'slate'}>
                              {c.transferredAt ? 'Transferido' : c.active ? 'Em triagem' : 'Encerrado'}
                            </Badge>
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-500">{formatDateTime(c.updatedAt)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      ) : null}
    </div>
  );
}
