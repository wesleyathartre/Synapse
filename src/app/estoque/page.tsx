'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Boxes, Search, ArrowDownCircle, ArrowUpCircle, Settings2, AlertTriangle, CheckCircle2, AlertCircle, Package } from 'lucide-react';
import { Card, Badge, Button, Input, Select, Field, Modal, Empty, StatCard } from '@/components/ui';
import { useAuth, useSegment } from '@/contexts/AuthContext';
import { formatDate } from '@/lib/format';
import { STOCK_MOVEMENT_LABELS } from '@/lib/stock';

interface StockProduct {
  id: string;
  code: string;
  label: string;
  emoji: string;
  category: string;
  unit: string;
  controlsStock: boolean;
  physicalStock: number;
  reservedStock: number;
  availableStock: number;
  minStock: number;
  status: 'OK' | 'BAIXO' | 'ZERADO';
}

interface MovementRow {
  id: string;
  productId: string;
  productCode: string;
  productLabel: string;
  type: string;
  quantity: number;
  physicalBefore: number;
  physicalAfter: number;
  reservedAfter: number;
  availableAfter: number;
  reason: string | null;
  supplier: string | null;
  note: string | null;
  policyNumber: string | null;
  userName: string | null;
  createdAt: string;
}

interface DeficitOrder {
  id: string;
  number: string;
  product: string;
  clientName: string;
  stockAlert: string;
}

const STATUS_META: Record<string, { label: string; color: string }> = {
  OK: { label: 'OK', color: 'emerald' },
  BAIXO: { label: 'Baixo', color: 'amber' },
  ZERADO: { label: 'Zerado', color: 'red' },
};

export default function EstoquePage() {
  const { loading: authLoading } = useAuth();
  const labels = useSegment();
  const allowed = labels.code === 'INDUSTRIA_DISTRIBUIDORA';

  const [loading, setLoading] = useState(true);
  const [products, setProducts] = useState<StockProduct[]>([]);
  const [movements, setMovements] = useState<MovementRow[]>([]);
  const [deficitOrders, setDeficitOrders] = useState<DeficitOrder[]>([]);
  const [stockRule, setStockRule] = useState<'AVISAR' | 'BLOQUEAR'>('AVISAR');
  const [canEdit, setCanEdit] = useState(false);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Modal entrada / saída
  const [moveModal, setMoveModal] = useState<{ product: StockProduct; type: 'ENTRADA' | 'SAIDA' } | null>(null);
  const [moveForm, setMoveForm] = useState({ quantity: '', reason: 'compra', supplier: '', note: '' });
  const [savingMove, setSavingMove] = useState(false);
  const [moveError, setMoveError] = useState('');

  // Modal config do produto
  const [cfgProduct, setCfgProduct] = useState<StockProduct | null>(null);
  const [cfgForm, setCfgForm] = useState({ unit: 'un', minStock: '0', controlsStock: true });
  const [savingCfg, setSavingCfg] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (statusFilter) qs.set('status', statusFilter);
      if (selectedProductId) qs.set('productId', selectedProductId);

      const res = await fetch(`/api/stock?${qs.toString()}`);
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setProducts(Array.isArray(data.products) ? data.products : []);
        setMovements(Array.isArray(data.movements) ? data.movements : []);
        setDeficitOrders(Array.isArray(data.deficitOrders) ? data.deficitOrders : []);
        setStockRule(data.stockRule === 'BLOQUEAR' ? 'BLOQUEAR' : 'AVISAR');
        setCanEdit(!!data.canEdit);
      }
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, selectedProductId]);

  useEffect(() => {
    if (authLoading) return;
    if (!allowed) {
      setLoading(false);
      return;
    }
    load();
  }, [authLoading, allowed, load]);

  const stats = useMemo(() => {
    const controlled = products.filter((p) => p.controlsStock);
    const totalAvail = controlled.reduce((s, p) => s + Math.max(0, p.availableStock), 0);
    const lowOrZero = controlled.filter((p) => p.status === 'BAIXO' || p.status === 'ZERADO').length;
    return {
      totalProducts: controlled.length,
      totalAvail: Math.round(totalAvail * 100) / 100,
      lowOrZero,
      deficits: deficitOrders.length,
    };
  }, [products, deficitOrders]);

  const openMove = (product: StockProduct, type: 'ENTRADA' | 'SAIDA') => {
    setMoveModal({ product, type });
    setMoveForm({
      quantity: '',
      reason: type === 'ENTRADA' ? 'compra' : 'perda',
      supplier: '',
      note: '',
    });
    setMoveError('');
  };

  const submitMove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!moveModal) return;
    setSavingMove(true);
    setMoveError('');
    try {
      const res = await fetch('/api/stock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'MOVE',
          productId: moveModal.product.id,
          type: moveModal.type,
          quantity: Number(moveForm.quantity),
          reason: moveForm.reason,
          supplier: moveForm.supplier,
          note: moveForm.note,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMoveError(data.error || 'Erro ao registrar movimentação.');
        return;
      }
      setMoveModal(null);
      setFeedback({
        type: 'ok',
        text: `${moveModal.type === 'ENTRADA' ? 'Entrada' : 'Saída'} registrada para ${moveModal.product.label}.`,
      });
      await load();
    } finally {
      setSavingMove(false);
    }
  };

  const openCfg = (product: StockProduct) => {
    setCfgProduct(product);
    setCfgForm({
      unit: product.unit || 'un',
      minStock: String(product.minStock ?? 0),
      controlsStock: product.controlsStock,
    });
  };

  const submitCfg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cfgProduct) return;
    setSavingCfg(true);
    try {
      const res = await fetch('/api/stock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'CONFIG_PRODUCT',
          productId: cfgProduct.id,
          unit: cfgForm.unit,
          minStock: Number(cfgForm.minStock) || 0,
          controlsStock: cfgForm.controlsStock,
        }),
      });
      if (res.ok) {
        setCfgProduct(null);
        setFeedback({ type: 'ok', text: `Configuração de ${cfgProduct.label} salva.` });
        await load();
      }
    } finally {
      setSavingCfg(false);
    }
  };

  const changeStockRule = async (next: 'AVISAR' | 'BLOQUEAR') => {
    setStockRule(next);
    const res = await fetch('/api/stock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'SET_RULE', stockRule: next }),
    });
    if (res.ok) {
      setFeedback({
        type: 'ok',
        text: next === 'BLOQUEAR'
          ? 'Regra alterada: vendas acima do saldo disponível serão bloqueadas.'
          : 'Regra alterada: vendas sem saldo serão permitidas com alerta.',
      });
    }
  };

  if (!authLoading && !allowed) {
    return (
      <div className="p-5 md:p-8 max-w-4xl mx-auto">
        <Card className="p-8 text-center">
          <Boxes size={36} className="mx-auto text-slate-300 mb-3" />
          <h1 className="text-lg font-bold text-slate-800">Estoque</h1>
          <p className="text-sm text-slate-500 mt-1">
            O controle de estoque é exclusivo para empresas de Indústria & Distribuidora.
          </p>
        </Card>
      </div>
    );
  }

  return (
    <div className="p-5 md:p-8 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold text-slate-800 flex items-center gap-2.5">
            <Boxes className="text-brand-600" size={26} /> Estoque
          </h1>
          <p className="text-slate-500 text-sm mt-1">
            Saldo físico, reservado em pedidos e disponível para venda.
          </p>
        </div>

        {canEdit && (
          <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs">
            <span className="font-semibold text-slate-600">Ao vender sem saldo:</span>
            <select
              value={stockRule}
              onChange={(e) => changeStockRule(e.target.value as 'AVISAR' | 'BLOQUEAR')}
              className="font-bold text-slate-800 bg-transparent focus:outline-none cursor-pointer"
            >
              <option value="AVISAR">Avisar (permite fechar)</option>
              <option value="BLOQUEAR">Bloquear venda</option>
            </select>
          </div>
        )}
      </div>

      {feedback && (
        <div
          className={`rounded-xl px-4 py-3 text-sm flex items-center justify-between gap-3 border ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <span className="flex items-center gap-2">
            {feedback.type === 'ok' ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
            {feedback.text}
          </span>
          <button type="button" onClick={() => setFeedback(null)} className="text-xs opacity-70 hover:opacity-100">
            Fechar
          </button>
        </div>
      )}

      {!loading && deficitOrders.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 space-y-1.5">
          <div className="flex items-center gap-2 text-sm font-bold text-amber-900">
            <AlertTriangle size={16} /> Pedidos vendidos sem saldo disponível ({deficitOrders.length})
          </div>
          <div className="text-xs text-amber-800 space-y-1">
            {deficitOrders.slice(0, 5).map((o) => (
              <div key={o.id}>
                <strong>{o.number}</strong> · {o.clientName} — {o.stockAlert}
              </div>
            ))}
          </div>
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 animate-pulse">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="h-24 rounded-2xl bg-white border border-slate-200" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard label="Produtos controlados" value={String(stats.totalProducts)} icon={<Package size={18} />} />
          <StatCard label="Total disponível" value={String(stats.totalAvail)} icon={<Boxes size={18} />} />
          <StatCard label="Estoque baixo / zerado" value={String(stats.lowOrZero)} icon={<AlertTriangle size={18} />} />
          <StatCard label="Pedidos sem saldo" value={String(stats.deficits)} icon={<AlertCircle size={18} />} />
        </div>
      )}

      {/* Filtros */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1 max-w-md">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <Input
            placeholder="Buscar produto ou código..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>
        <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="sm:w-48">
          <option value="">Todos os status</option>
          <option value="OK">OK</option>
          <option value="BAIXO">Estoque baixo</option>
          <option value="ZERADO">Zerado</option>
        </Select>
        {selectedProductId && (
          <Button variant="secondary" onClick={() => setSelectedProductId(null)}>
            Ver histórico geral
          </Button>
        )}
      </div>

      {/* Tabela de produtos */}
      <Card className="overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3 animate-pulse">
            {[...Array(4)].map((_, i) => (
              <div key={i} className="h-12 bg-slate-100 rounded-xl" />
            ))}
          </div>
        ) : products.length === 0 ? (
          <Empty>Nenhum produto encontrado para os filtros aplicados.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 text-slate-500 text-left text-xs uppercase tracking-wider">
                  <th className="px-4 py-3 font-semibold">Produto</th>
                  <th className="px-4 py-3 font-semibold text-right">Físico</th>
                  <th className="px-4 py-3 font-semibold text-right">Reservado</th>
                  <th className="px-4 py-3 font-semibold text-right">Disponível</th>
                  <th className="px-4 py-3 font-semibold text-right">Mínimo</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 font-semibold text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {products.map((p) => {
                  const st = STATUS_META[p.status] || STATUS_META.OK;
                  return (
                    <tr
                      key={p.id}
                      onClick={() => setSelectedProductId(p.id)}
                      className={`hover:bg-slate-50/70 cursor-pointer ${selectedProductId === p.id ? 'bg-brand-50/40' : ''}`}
                    >
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-800">{p.emoji} {p.label}</div>
                        <div className="text-xs text-slate-400 font-mono">
                          {p.code} · {p.unit} {!p.controlsStock && '· não controla estoque'}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-medium text-slate-700">
                        {p.controlsStock ? `${p.physicalStock} ${p.unit}` : '—'}
                      </td>
                      <td className="px-4 py-3 text-right text-amber-700 font-medium">
                        {p.controlsStock ? `${p.reservedStock} ${p.unit}` : '—'}
                      </td>
                      <td className={`px-4 py-3 text-right font-bold ${p.availableStock <= 0 ? 'text-red-600' : 'text-emerald-700'}`}>
                        {p.controlsStock ? `${p.availableStock} ${p.unit}` : '—'}
                      </td>
                      <td className="px-4 py-3 text-right text-slate-500">
                        {p.controlsStock ? `${p.minStock} ${p.unit}` : '—'}
                      </td>
                      <td className="px-4 py-3">
                        {p.controlsStock ? <Badge color={st.color}>{st.label}</Badge> : <Badge color="slate">Livre</Badge>}
                      </td>
                      <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                        {canEdit ? (
                          <div className="inline-flex items-center justify-end gap-1">
                            {p.controlsStock && (
                              <>
                                <button
                                  type="button"
                                  title="Registrar entrada"
                                  onClick={() => openMove(p, 'ENTRADA')}
                                  className="p-1.5 text-emerald-600 hover:bg-emerald-50 rounded-lg"
                                >
                                  <ArrowDownCircle size={16} />
                                </button>
                                <button
                                  type="button"
                                  title="Registrar saída manual"
                                  onClick={() => openMove(p, 'SAIDA')}
                                  className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg"
                                >
                                  <ArrowUpCircle size={16} />
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              title="Configurar estoque do produto"
                              onClick={() => openCfg(p)}
                              className="p-1.5 text-slate-400 hover:text-brand-600 hover:bg-slate-100 rounded-lg"
                            >
                              <Settings2 size={16} />
                            </button>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">Somente leitura</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Movimentações recentes / ficha */}
      <Card className="overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <h2 className="font-bold text-slate-800 text-sm">
            {selectedProductId ? 'Movimentações do produto selecionado' : 'Últimas movimentações'}
          </h2>
          <span className="text-xs text-slate-400">{movements.length} registro(s)</span>
        </div>
        {movements.length === 0 ? (
          <div className="p-6 text-center text-sm text-slate-400">Nenhuma movimentação registrada ainda.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-500 text-left uppercase">
                  <th className="px-4 py-2.5">Data</th>
                  <th className="px-4 py-2.5">Produto</th>
                  <th className="px-4 py-2.5">Tipo</th>
                  <th className="px-4 py-2.5 text-right">Qtd</th>
                  <th className="px-4 py-2.5 text-right">Físico</th>
                  <th className="px-4 py-2.5 text-right">Disponível</th>
                  <th className="px-4 py-2.5">Motivo / Pedido</th>
                  <th className="px-4 py-2.5">Usuário</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {movements.map((m) => (
                  <tr key={m.id}>
                    <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">{formatDate(m.createdAt)}</td>
                    <td className="px-4 py-2.5 font-medium text-slate-800">{m.productLabel}</td>
                    <td className="px-4 py-2.5">
                      <Badge color={m.type === 'ENTRADA' || m.type === 'LIBERACAO' ? 'emerald' : m.type === 'SAIDA' ? 'red' : 'blue'}>
                        {STOCK_MOVEMENT_LABELS[m.type] || m.type}
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5 text-right font-bold">{m.quantity}</td>
                    <td className="px-4 py-2.5 text-right text-slate-600">{m.physicalAfter}</td>
                    <td className="px-4 py-2.5 text-right font-semibold text-slate-800">{m.availableAfter}</td>
                    <td className="px-4 py-2.5 text-slate-500">
                      {[m.reason, m.policyNumber, m.supplier, m.note].filter(Boolean).join(' · ') || '—'}
                    </td>
                    <td className="px-4 py-2.5 text-slate-500">{m.userName || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Modal Entrada / Saída */}
      <Modal
        open={!!moveModal}
        onClose={() => !savingMove && setMoveModal(null)}
        title={moveModal ? `${moveModal.type === 'ENTRADA' ? 'Entrada' : 'Saída manual'} — ${moveModal.product.label}` : ''}
        maxWidth="max-w-md"
      >
        {moveModal && (
          <form onSubmit={submitMove} className="space-y-4">
            {moveError && (
              <div className="bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg px-3 py-2">
                {moveError}
              </div>
            )}
            <div className="text-xs text-slate-500 bg-slate-50 rounded-lg px-3 py-2">
              Físico atual: <strong>{moveModal.product.physicalStock} {moveModal.product.unit}</strong> ·
              Disponível: <strong>{moveModal.product.availableStock} {moveModal.product.unit}</strong>
            </div>
            <Field label={`Quantidade (${moveModal.product.unit}) *`}>
              <Input
                type="number"
                step="0.01"
                min="0.01"
                value={moveForm.quantity}
                onChange={(e) => setMoveForm({ ...moveForm, quantity: e.target.value })}
                required
              />
            </Field>
            <Field label="Motivo">
              <Select value={moveForm.reason} onChange={(e) => setMoveForm({ ...moveForm, reason: e.target.value })}>
                {moveModal.type === 'ENTRADA' ? (
                  <>
                    <option value="compra">Compra / Reposição</option>
                    <option value="devolucao">Devolução de cliente</option>
                    <option value="ajuste">Ajuste positivo</option>
                  </>
                ) : (
                  <>
                    <option value="perda">Perda</option>
                    <option value="avaria">Avaria</option>
                    <option value="uso_interno">Uso interno</option>
                    <option value="ajuste">Ajuste negativo</option>
                  </>
                )}
              </Select>
            </Field>
            {moveModal.type === 'ENTRADA' && (
              <Field label="Fornecedor (opcional)">
                <Input
                  value={moveForm.supplier}
                  onChange={(e) => setMoveForm({ ...moveForm, supplier: e.target.value })}
                  placeholder="Ex.: Fábrica / Papelão Sul"
                />
              </Field>
            )}
            <Field label="Observação">
              <Input
                value={moveForm.note}
                onChange={(e) => setMoveForm({ ...moveForm, note: e.target.value })}
                placeholder="Detalhes opcionais"
              />
            </Field>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setMoveModal(null)}>Cancelar</Button>
              <Button type="submit" disabled={savingMove}>
                {savingMove ? 'Salvando...' : 'Confirmar'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Modal Configuração de Produto */}
      <Modal
        open={!!cfgProduct}
        onClose={() => !savingCfg && setCfgProduct(null)}
        title={cfgProduct ? `Configurar estoque — ${cfgProduct.label}` : ''}
        maxWidth="max-w-md"
      >
        {cfgProduct && (
          <form onSubmit={submitCfg} className="space-y-4">
            <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={cfgForm.controlsStock}
                onChange={(e) => setCfgForm({ ...cfgForm, controlsStock: e.target.checked })}
                className="w-4 h-4 rounded border-slate-300 text-brand-600"
              />
              Controlar estoque deste produto
            </label>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Unidade">
                <Select value={cfgForm.unit} onChange={(e) => setCfgForm({ ...cfgForm, unit: e.target.value })}>
                  <option value="un">Unidade (un)</option>
                  <option value="cx">Caixa (cx)</option>
                  <option value="kg">Quilo (kg)</option>
                  <option value="m">Metro (m)</option>
                </Select>
              </Field>
              <Field label="Estoque mínimo">
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  value={cfgForm.minStock}
                  onChange={(e) => setCfgForm({ ...cfgForm, minStock: e.target.value })}
                />
              </Field>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setCfgProduct(null)}>Cancelar</Button>
              <Button type="submit" disabled={savingCfg}>{savingCfg ? 'Salvando...' : 'Salvar'}</Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
