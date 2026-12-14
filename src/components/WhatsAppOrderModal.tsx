'use client';

import { useEffect, useState } from 'react';
import {
  MessageSquareText,
  Sparkles,
  Loader2,
  ArrowLeft,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { Modal, Field, Input, Select, Textarea, Button } from '@/components/ui';
import { useProducts } from '@/contexts/ProductsContext';
import { useSegment } from '@/contexts/AuthContext';
import { STAGES } from '@/lib/constants';

export interface WhatsAppImportResult {
  client: { id: string; name: string };
  lead: { id: string };
  deal: { id: string; title: string };
  reusedClient: boolean;
  reusedLead: boolean;
}

interface WhatsAppOrderModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (res: WhatsAppImportResult) => void;
}

const OPEN_STAGES = STAGES.filter((s) => s.key !== 'GANHO');

export function WhatsAppOrderModal({ open, onClose, onCreated }: WhatsAppOrderModalProps) {
  const { groups: PRODUCT_GROUPS, defaultProductCode } = useProducts();
  const labels = useSegment();
  const isSeguros = labels.code === 'SEGUROS';

  const [step, setStep] = useState<'paste' | 'review'>('paste');
  const [rawMessage, setRawMessage] = useState('');
  const [hintName, setHintName] = useState('');
  const [hintPhone, setHintPhone] = useState('');

  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [usedAI, setUsedAI] = useState(false);

  // Campos editáveis de conferência (etapa 2)
  const [nome, setNome] = useState('');
  const [telefone, setTelefone] = useState('');
  const [produtoCodigo, setProdutoCodigo] = useState(defaultProductCode);
  const [produtoTexto, setProdutoTexto] = useState('');
  const [quantidade, setQuantidade] = useState('');
  const [valor, setValor] = useState('');
  const [prazo, setPrazo] = useState('');
  const [stage, setStage] = useState('NOVO');
  const [expectedCloseDate, setExpectedCloseDate] = useState('');

  useEffect(() => {
    if (open) {
      setStep('paste');
      setRawMessage('');
      setHintName('');
      setHintPhone('');
      setParsing(false);
      setSaving(false);
      setError('');
      setNotice(null);
      setUsedAI(false);
      setNome('');
      setTelefone('');
      setProdutoCodigo(defaultProductCode);
      setProdutoTexto('');
      setQuantidade('');
      setValor('');
      setPrazo('');
      setStage('NOVO');
      setExpectedCloseDate('');
    }
  }, [open, defaultProductCode]);

  const enterManualReview = (customNotice?: string) => {
    setError('');
    setUsedAI(false);
    setNotice(
      customNotice ||
        'Modo manual ativado — confira ou complete os campos abaixo. O texto original foi preservado.',
    );
    setNome(hintName.trim());
    setTelefone(hintPhone.trim());
    setProdutoCodigo(defaultProductCode);
    setStep('review');
  };

  const handleParse = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = rawMessage.trim();
    if (!text) {
      setError('Cole a mensagem ou conversa do WhatsApp antes de interpretar.');
      return;
    }
    setParsing(true);
    setError('');
    setNotice(null);

    try {
      const res = await fetch('/api/whatsapp/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text, name: hintName, phone: hintPhone }),
      });

      if (!res.ok) {
        // Nunca trava com erro genérico: cai direto para preenchimento manual preservando o texto.
        enterManualReview(
          'Não foi possível interpretar automaticamente agora — preencha os campos manualmente; o texto colado foi preservado.',
        );
        return;
      }

      const data = await res.json();
      const draft = data.draft || {};
      setNome(draft.nome || hintName.trim() || '');
      setTelefone(draft.telefone || hintPhone.trim() || '');
      setProdutoCodigo(draft.produtoCodigo || defaultProductCode);
      setProdutoTexto(draft.produtoTexto || '');
      setQuantidade(draft.quantidade ? String(draft.quantidade) : '');
      setValor(draft.valorCitado ? String(draft.valorCitado) : '');
      setPrazo(draft.prazoCitado || '');
      setUsedAI(!!data.usedAI);
      setNotice(data.fallbackNotice || null);
      setStep('review');
    } catch {
      enterManualReview(
        'Sem conexão com o interpretador — preencha os campos manualmente; o texto colado foi preservado.',
      );
    } finally {
      setParsing(false);
    }
  };

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nome.trim()) {
      setError('Informe o nome do cliente para salvar.');
      return;
    }
    setSaving(true);
    setError('');

    try {
      const res = await fetch('/api/whatsapp/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawMessage: rawMessage.trim(),
          nome: nome.trim(),
          telefone: telefone.trim(),
          produtoCodigo,
          produtoTexto: produtoTexto.trim(),
          quantidade: quantidade ? Number(quantidade) : null,
          valor: valor ? Number(valor) : 0,
          prazo: prazo.trim(),
          stage,
          expectedCloseDate: expectedCloseDate || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Não foi possível salvar a oportunidade.');
        return;
      }
      onCreated(data);
      onClose();
    } catch {
      setError('Erro de conexão ao salvar no funil.');
    } finally {
      setSaving(false);
    }
  };

  const placeholderMessage = isSeguros
    ? 'Cole aqui a mensagem ou conversa do cliente no WhatsApp...\nEx.: "Oi, sou o Marcelo (11) 98888-7777, quero cotar seguro auto para um Onix 2023 até sexta."'
    : 'Cole aqui a mensagem ou conversa do cliente no WhatsApp...\nEx.: "Oi, sou o Marcos (11) 98888-7777, quero mil caixas usadas para sexta-feira."';

  return (
    <Modal
      open={open}
      onClose={() => !parsing && !saving && onClose()}
      title={labels.whatsappModalTitle}
      icon={<MessageSquareText size={18} className="text-emerald-600" />}
      maxWidth="max-w-2xl"
    >
      {step === 'paste' ? (
        <form onSubmit={handleParse} className="space-y-4">
          {error && (
            <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2 flex items-center gap-2">
              <AlertCircle size={16} className="shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <Field label="Mensagem ou conversa do WhatsApp *">
            <Textarea
              id="wa-raw-message"
              rows={6}
              value={rawMessage}
              onChange={(e) => setRawMessage(e.target.value)}
              placeholder={placeholderMessage}
              autoFocus
            />
          </Field>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field label="Nome do cliente (opcional)">
              <Input
                value={hintName}
                onChange={(e) => setHintName(e.target.value)}
                placeholder="Se já souber, preencha aqui"
              />
            </Field>
            <Field label="Telefone / WhatsApp (opcional)">
              <Input
                value={hintPhone}
                onChange={(e) => setHintPhone(e.target.value)}
                placeholder="(11) 99999-0000"
              />
            </Field>
          </div>

          <p className="text-xs text-slate-500">
            Nada será salvo nem fechado automaticamente — você vai conferir e poder editar todos os campos antes de criar a oportunidade no funil.
          </p>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <Button
              type="button"
              variant="ghost"
              disabled={parsing || !rawMessage.trim()}
              onClick={() => enterManualReview()}
              className="text-xs"
            >
              Preencher manualmente
            </Button>
            <div className="flex items-center gap-2">
              <Button type="button" variant="secondary" disabled={parsing} onClick={onClose}>
                Cancelar
              </Button>
              <Button id="btn-wa-interpretar" type="submit" disabled={parsing}>
                {parsing ? (
                  <>
                    <Loader2 size={16} className="animate-spin" /> Interpretando...
                  </>
                ) : (
                  <>
                    <Sparkles size={16} /> Interpretar conversa
                  </>
                )}
              </Button>
            </div>
          </div>
        </form>
      ) : (
        <form onSubmit={handleConfirm} className="space-y-4">
          {usedAI ? (
            <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 flex items-center gap-2">
              <CheckCircle2 size={15} className="shrink-0" />
              <span>Campos extraídos pela IA — confira e ajuste tudo o que quiser antes de confirmar.</span>
            </div>
          ) : (
            notice && (
              <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 flex items-center gap-2">
                <AlertCircle size={15} className="shrink-0" />
                <span>{notice}</span>
              </div>
            )
          )}

          {error && (
            <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field label="Nome do cliente *">
              <Input
                id="wa-review-nome"
                value={nome}
                onChange={(e) => setNome(e.target.value)}
                required
                placeholder="Nome do cliente ou empresa"
              />
            </Field>
            <Field label="Telefone / WhatsApp">
              <Input
                id="wa-review-telefone"
                value={telefone}
                onChange={(e) => setTelefone(e.target.value)}
                placeholder="(11) 99999-0000 — evita duplicidade"
              />
            </Field>

            <Field label={labels.whatsappProductLabel}>
              <Select
                id="wa-review-produto-codigo"
                value={produtoCodigo}
                onChange={(e) => setProdutoCodigo(e.target.value)}
              >
                {PRODUCT_GROUPS.map((g) => (
                  <optgroup key={g.key} label={g.label}>
                    {g.options.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </Select>
            </Field>
            <Field label={isSeguros ? 'Detalhe do item / cobertura' : 'Descrição do produto pedido'}>
              <Input
                id="wa-review-produto-texto"
                value={produtoTexto}
                onChange={(e) => setProdutoTexto(e.target.value)}
                placeholder={isSeguros ? 'Ex.: Onix 2023 completo' : 'Ex.: caixas usadas'}
              />
            </Field>

            <Field label={labels.whatsappQtyLabel}>
              <Input
                id="wa-review-quantidade"
                type="number"
                min="1"
                step="1"
                value={quantidade}
                onChange={(e) => setQuantidade(e.target.value)}
                placeholder="Vazio se não informado"
              />
            </Field>
            <Field label={labels.whatsappValueLabel}>
              <Input
                id="wa-review-valor"
                type="number"
                min="0"
                step="0.01"
                value={valor}
                onChange={(e) => setValor(e.target.value)}
                placeholder="Deixe vazio se não houve preço"
              />
            </Field>

            <Field label="Prazo citado">
              <Input
                id="wa-review-prazo"
                value={prazo}
                onChange={(e) => setPrazo(e.target.value)}
                placeholder="Ex.: sexta-feira, 10 dias..."
              />
            </Field>
            <Field label="Etapa inicial no funil">
              <Select value={stage} onChange={(e) => setStage(e.target.value)}>
                {OPEN_STAGES.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}
                  </option>
                ))}
              </Select>
            </Field>

            <Field label="Previsão de fechamento (opcional)">
              <Input
                type="date"
                value={expectedCloseDate}
                onChange={(e) => setExpectedCloseDate(e.target.value)}
              />
            </Field>
          </div>

          <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
              Texto original preservado (será anexado ao registro)
            </p>
            <p className="text-xs text-slate-600 whitespace-pre-wrap max-h-28 overflow-y-auto">
              {rawMessage}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <Button
              type="button"
              variant="ghost"
              disabled={saving}
              onClick={() => {
                setError('');
                setStep('paste');
              }}
            >
              <ArrowLeft size={15} /> Voltar
            </Button>
            <div className="flex items-center gap-2">
              <Button type="button" variant="secondary" disabled={saving} onClick={onClose}>
                Cancelar
              </Button>
              <Button id="btn-wa-confirmar" type="submit" disabled={saving}>
                {saving ? (
                  <>
                    <Loader2 size={16} className="animate-spin" /> Salvando...
                  </>
                ) : (
                  'Confirmar e criar no funil'
                )}
              </Button>
            </div>
          </div>
        </form>
      )}
    </Modal>
  );
}
