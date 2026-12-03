import { useEffect, useState } from 'react';
import { ROTULO_FASE, sinalDoTempo, textoTempo, type TempoFase } from '@etiquetas/shared';

const COR = { SEM_LIMITE: 'text-slate-700', NO_PRAZO: 'text-emerald-700', QUASE: 'text-amber-700', ESTOURADO: 'text-red-700' } as const;

/** Conta a partir do tempo que o servidor mediu: o relógio do computador só marca a passagem. */
export function Cronometro({ tempo, lidoEm, limite = false }: { tempo: TempoFase; lidoEm: number; limite?: boolean }) {
  const [agora, setAgora] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setAgora(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  if (tempo.segundos === null) return <span className="text-xs text-slate-400" title="Este pedido é de antes do controle de tempo.">—</span>;
  const segundos = tempo.segundos + Math.max(0, Math.floor((agora - lidoEm) / 1000));
  const sinal = sinalDoTempo(segundos, tempo.prazoMinutos);
  const passou = sinal === 'ESTOURADO' ? `passou ${textoTempo(segundos - tempo.prazoMinutos! * 60)} do limite` : tempo.prazoMinutos ? `limite ${tempo.prazoMinutos} min` : '';
  return (
    <span className={`tabular-nums ${COR[sinal]}`} data-testid="cronometro" data-sinal={sinal} title={`${ROTULO_FASE[tempo.fase].titulo}${passou ? `: ${passou}` : ''}`}>
      <span className="font-display font-bold">{textoTempo(segundos)}</span>
      {limite && passou && <span className="ml-1.5 text-xs">{passou}</span>}
    </span>
  );
}
