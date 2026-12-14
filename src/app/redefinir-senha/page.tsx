'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Eye, EyeOff, Loader2, CheckCircle2, ArrowLeft } from 'lucide-react';

function ResetForm() {
  const params = useSearchParams();
  const token = params.get('token') || '';

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  const inputCls =
    'w-full px-3 py-2.5 border border-slate-200 rounded-lg text-sm outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!token) {
      setError('Link de redefinição ausente ou inválido.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('As senhas digitadas não conferem.');
      return;
    }
    setLoading(true);
    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, newPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Não foi possível redefinir a senha.');
        return;
      }
      setDone(true);
    } catch {
      setError('Erro de conexão com o servidor.');
    } finally {
      setLoading(false);
    }
  };

  if (done) {
    return (
      <div className="text-center space-y-4">
        <div className="w-12 h-12 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto">
          <CheckCircle2 size={24} />
        </div>
        <h2 className="text-lg font-bold text-slate-800">Senha alterada com sucesso!</h2>
        <p className="text-sm text-slate-500">Você já pode entrar no Synapse CRM com sua nova senha.</p>
        <Link
          href="/login"
          className="inline-flex w-full items-center justify-center bg-brand-600 hover:bg-brand-700 text-white font-semibold py-2.5 rounded-lg transition-all"
        >
          Ir para o login
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <h2 className="text-lg font-bold text-slate-800">Criar nova senha</h2>
        <p className="text-xs text-slate-500 mt-1">
          Mínimo de 8 caracteres, contendo pelo menos uma letra e um número.
        </p>
      </div>

      {!token && (
        <div className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">
          Link inválido ou incompleto. Solicite um novo link na tela de login.
        </div>
      )}

      {error && (
        <div className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">
          {error}
        </div>
      )}

      <div>
        <label className="block text-xs font-bold text-slate-500 mb-1.5">Nova senha</label>
        <div className="relative">
          <input
            type={showPass ? 'text' : 'password'}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className={inputCls}
            placeholder="Mín. 8 caracteres, letra e número"
            required
          />
          <button
            type="button"
            onClick={() => setShowPass(!showPass)}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400"
          >
            {showPass ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        </div>
      </div>

      <div>
        <label className="block text-xs font-bold text-slate-500 mb-1.5">Confirmar nova senha</label>
        <input
          type={showPass ? 'text' : 'password'}
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          className={inputCls}
          placeholder="Repita a nova senha"
          required
        />
      </div>

      <button
        type="submit"
        disabled={loading || !token}
        className="w-full bg-brand-600 hover:bg-brand-700 text-white font-semibold py-2.5 rounded-lg transition-all active:scale-95 disabled:opacity-60 flex items-center justify-center gap-2"
      >
        {loading && <Loader2 size={18} className="animate-spin" />}
        {loading ? 'Salvando...' : 'Salvar nova senha'}
      </button>

      <Link
        href="/login"
        className="flex items-center justify-center gap-1.5 text-xs text-slate-500 hover:text-brand-600 pt-1"
      >
        <ArrowLeft size={14} /> Voltar para o login
      </Link>
    </form>
  );
}

export default function RedefinirSenhaPage() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-900 via-slate-900 to-brand-950 p-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-6">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/logo-full.png"
            alt="Synapse CRM"
            className="mx-auto mb-3 w-64 max-w-full rounded-2xl shadow-lg shadow-brand-500/20"
          />
        </div>
        <div className="bg-white rounded-2xl shadow-2xl p-8">
          <Suspense fallback={<div className="py-8 flex justify-center text-slate-400"><Loader2 className="animate-spin" /></div>}>
            <ResetForm />
          </Suspense>
        </div>
      </div>
    </div>
  );
}
