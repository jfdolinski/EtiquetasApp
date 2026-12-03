import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ROTULO_FASE, sinalDoTempo, textoTempo, type AuditoriaDoPedido, type EventoAuditoria } from '@etiquetas/shared';
import { api } from '../../api';
import { useAuth } from '../../auth';
import { Alerta, Modal } from '../../components/ui';

const comSegundos = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });

const TIPOS: { valor: EventoAuditoria['tipo'] | ''; rotulo: string }[] = [
  { valor: '', rotulo: 'Tudo' },
  { valor: 'EVENTO', rotulo: 'Ações' },
  { valor: 'CAMPOS', rotulo: 'Alterações' },
  { valor: 'CONFERENCIA', rotulo: 'Conferência' },
];

/** O limite e o que passou dele, em palavras: a cor nunca fica sozinha. */
function Prazo({ segundos, minutos }: { segundos: number; minutos: number | null }) {
  if (!minutos) return <span className="text-slate-400">sem limite</span>;
  const passou = sinalDoTempo(segundos, minutos) === 'ESTOURADO';
  return <span className={passou ? 'font-semibold text-red-700' : 'text-emerald-700'}>{passou ? `passou ${textoTempo(segundos - minutos * 60)} de ${minutos} min` : `dentro de ${minutos} min`}</span>;
}

export function AuditoriaPedido({ id, numero, aoFechar }: { id: string; numero: number; aoFechar: () => void }) {
  const { empresaId } = useAuth();
  const [tipo, setTipo] = useState<EventoAuditoria['tipo'] | ''>('');
  const { data, error } = useQuery({ queryKey: ['pedido-auditoria', empresaId, id], queryFn: () => api<AuditoriaDoPedido>(`/pedidos/${id}/auditoria`), refetchInterval: 15_000 });
  const eventos = (data?.eventos ?? []).filter((e) => !tipo || e.tipo === tipo);
  const total = data?.fases.reduce((n, f) => n + f.segundos, 0) ?? 0;
  return (
    <Modal titulo={`Auditoria do pedido nº ${numero}`} aberto largo aoFechar={aoFechar}>
      <div className="max-h-[75vh] space-y-5 overflow-y-auto" data-testid="auditoria-pedido">
        {error && <Alerta>{(error as Error).message}</Alerta>}
        {data?.incompleta && <Alerta tipo="info">Este pedido é de antes da auditoria: só aparece o que aconteceu depois.</Alerta>}
        {data && (
          <>
            <section>
              <h3 className="mb-2 text-sm font-semibold text-slate-900">
                Tempo em cada fase{total > 0 && <span className="ml-2 font-normal text-slate-500">no total, {textoTempo(total)}</span>}
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-sm" data-testid="tempos-pedido">
                  <thead className="text-left text-xs text-slate-500">
                    <tr>
                      <th className="py-1 font-medium">Fase</th>
                      <th className="py-1 font-medium">Começou</th>
                      <th className="py-1 font-medium">Terminou</th>
                      <th className="py-1 text-right font-medium">Tempo</th>
                      <th className="py-1 pl-4 font-medium">Limite</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.fases.map((f) => (
                      <tr key={f.inicio + f.fase} className="border-t border-slate-100">
                        <td className="py-1.5 font-medium">{ROTULO_FASE[f.fase].titulo}</td>
                        <td className="py-1.5 tabular-nums">{comSegundos(f.inicio)}</td>
                        <td className="py-1.5 tabular-nums">{f.fim ? comSegundos(f.fim) : 'em andamento'}</td>
                        <td className="py-1.5 text-right font-display font-bold tabular-nums">{textoTempo(f.segundos)}</td>
                        <td className="py-1.5 pl-4 text-xs"><Prazo segundos={f.segundos} minutos={f.prazoMinutos} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {data.totais.some((t) => t.vezes > 1) && (
                <p className="mt-2 text-xs text-slate-600">Somando as vezes: {data.totais.filter((t) => t.vezes > 1).map((t) => `${ROTULO_FASE[t.fase].titulo} ${textoTempo(t.segundos)} (${t.vezes} vezes)`).join(', ')}.</p>
              )}
            </section>
            <section>
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <h3 className="mr-2 text-sm font-semibold text-slate-900">O que aconteceu</h3>
                {TIPOS.map((t) => (
                  <button key={t.rotulo} type="button" aria-pressed={tipo === t.valor} onClick={() => setTipo(t.valor)} className={`rounded-full px-3 py-1 text-xs font-medium ${tipo === t.valor ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}>
                    {t.rotulo}
                  </button>
                ))}
              </div>
              {eventos.length === 0 && <p className="text-sm text-slate-500">Nada por aqui.</p>}
              <ol className="divide-y divide-slate-100 text-sm">
                {eventos.map((e) => (
                  <li key={e.id} className="grid gap-x-4 py-1.5 sm:grid-cols-[10.5rem_minmax(0,1fr)_9rem]">
                    <span className="text-xs text-slate-500 tabular-nums">{comSegundos(e.em)}</span>
                    <span className="min-w-0 break-words">
                      {e.tipo !== 'CAMPOS' && e.texto}
                      {e.campos.map((c) => (
                        <span key={c.campo} className="block"><strong className="font-medium">{c.campo}:</strong> de {c.de} para {c.para}</span>
                      ))}
                    </span>
                    <span className="text-xs text-slate-600">{e.por ?? (e.tipo === 'EVENTO' ? 'cliente ou sistema' : '')}</span>
                  </li>
                ))}
              </ol>
            </section>
          </>
        )}
      </div>
    </Modal>
  );
}
