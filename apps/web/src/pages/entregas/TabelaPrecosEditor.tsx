import { useEffect, useState } from 'react';
import { ESPERA_BLOCO_MINUTOS, ESPERA_TOLERANCIA_PADRAO_MINUTOS, faixasDoTipo, MAX_FAIXAS_KM, percentualDoEntregador, ROTULO_TIPO_CHAMADA, TIPOS_CHAMADA, type TabelaPrecos, type TipoChamada } from '@etiquetas/shared';
import { Botao, Campo } from '../../components/ui';

const reais = (c: number) => (c / 100).toFixed(2).replace('.', ',');
const centavos = (t: string) => Math.round(Number(t.trim().replace(/\./g, '').replace(',', '.')) * 100);
const km = (t: string) => Number(t.trim().replace(',', '.'));

type Faixa = { ate: string; valor: string };
type Textos = { base: string; porKm: string; km: string; porParada: string; taxa: string; tolerancia: string; espera: string; percentual: string; porFaixas: boolean; faixas: Faixa[] };

function textos(t: TabelaPrecos): Record<TipoChamada, Textos> {
  return Object.fromEntries(
    TIPOS_CHAMADA.map((tipo) => {
      const p = t[tipo];
      const faixas = faixasDoTipo(p).map((f) => ({ ate: String(f.ateKm).replace('.', ','), valor: reais(f.valorCentavos) }));
      return [
        tipo,
        {
          base: reais(p.baseCentavos),
          porKm: reais(p.porKmCentavos),
          km: String(p.kmIncluso),
          porParada: reais(p.porParadaCentavos ?? 0),
          taxa: reais(p.taxaCancelamentoCentavos ?? 0),
          tolerancia: String(p.esperaToleranciaMinutos ?? ESPERA_TOLERANCIA_PADRAO_MINUTOS),
          espera: reais(p.esperaPorBlocoCentavos ?? 0),
          percentual: String(percentualDoEntregador(p)),
          porFaixas: faixas.length > 0,
          faixas,
        },
      ];
    }),
  ) as Record<TipoChamada, Textos>;
}

function tabela(x: Record<TipoChamada, Textos>): TabelaPrecos {
  return Object.fromEntries(
    TIPOS_CHAMADA.map((t) => [
      t,
      {
        baseCentavos: centavos(x[t].base),
        porKmCentavos: centavos(x[t].porKm),
        kmIncluso: Number(x[t].km.replace(',', '.')),
        porParadaCentavos: centavos(x[t].porParada || '0'),
        taxaCancelamentoCentavos: centavos(x[t].taxa || '0'),
        esperaToleranciaMinutos: Number(x[t].tolerancia || '0'),
        esperaPorBlocoCentavos: centavos(x[t].espera || '0'),
        // Vazio = 100 %; texto que não é inteiro vai como está e a validação avisa.
        percentualEntregador: x[t].percentual.trim() === '' ? 100 : Number(x[t].percentual.replace(',', '.')),
        ...(x[t].porFaixas ? { faixasKm: x[t].faixas.map((f) => ({ ateKm: km(f.ate), valorCentavos: centavos(f.valor) })) } : {}),
      },
    ]),
  ) as TabelaPrecos;
}

/** Taxa de entrega por tipo de serviço e a parte do entregador nela (empresa na aba Taxas de entrega; super-admin no padrão da plataforma). */
export function TabelaPrecosEditor({ inicial, mudar }: { inicial: TabelaPrecos; mudar: (t: TabelaPrecos) => void }) {
  const [x, setX] = useState(() => textos(inicial));
  useEffect(() => setX(textos(inicial)), [inicial]);
  const aplicar = (t: TipoChamada, parte: Partial<Textos>) => {
    const novo = { ...x, [t]: { ...x[t], ...parte } };
    setX(novo);
    mudar(tabela(novo));
  };
  const trocar = (t: TipoChamada, campo: Exclude<keyof Textos, 'porFaixas' | 'faixas'>, v: string) => aplicar(t, { [campo]: v });
  const trocarFaixa = (t: TipoChamada, i: number, parte: Partial<Faixa>) => aplicar(t, { faixas: x[t].faixas.map((f, j) => (j === i ? { ...f, ...parte } : f)) });
  return (
    <div className="space-y-5">
      {TIPOS_CHAMADA.map((t) => {
        const nome = ROTULO_TIPO_CHAMADA[t];
        const v = x[t];
        return (
          <div key={t} className="space-y-2" data-testid={`precos-${t}`}>
            <label className="flex items-center gap-2 text-sm font-medium">
              <input
                type="checkbox"
                checked={v.porFaixas}
                onChange={(e) => aplicar(t, { porFaixas: e.target.checked, faixas: e.target.checked && v.faixas.length === 0 ? [{ ate: '5', valor: v.base }] : v.faixas })}
              />
              {nome}: cobrar por faixas de km
            </label>
            {v.porFaixas && (
              <div className="space-y-2 rounded-md border border-slate-200 p-3" data-testid={`faixas-${t}`}>
                {v.faixas.map((f, i) => {
                  const de = i === 0 ? '0' : v.faixas[i - 1].ate || '…';
                  return (
                    <div key={i} className="flex flex-wrap items-end gap-2" data-testid="faixa-km">
                      <span className="pb-2 text-sm text-slate-600">De {de} km até</span>
                      <div className="w-24">
                        <Campo rotulo={`Faixa ${i + 1}: até (km)`} inputMode="decimal" value={f.ate} onChange={(e) => trocarFaixa(t, i, { ate: e.target.value })} />
                      </div>
                      <div className="w-28">
                        <Campo rotulo={`Faixa ${i + 1}: taxa (R$)`} inputMode="decimal" value={f.valor} onChange={(e) => trocarFaixa(t, i, { valor: e.target.value })} />
                      </div>
                      <Botao variante="secundario" type="button" onClick={() => aplicar(t, { faixas: v.faixas.filter((_, j) => j !== i) })} disabled={v.faixas.length === 1}>
                        Tirar
                      </Botao>
                    </div>
                  );
                })}
                <Botao
                  variante="secundario"
                  type="button"
                  disabled={v.faixas.length >= MAX_FAIXAS_KM}
                  onClick={() => {
                    const ultima = v.faixas[v.faixas.length - 1];
                    const proxima = ultima && Number.isFinite(km(ultima.ate)) ? String(km(ultima.ate) + 5).replace('.', ',') : '';
                    aplicar(t, { faixas: [...v.faixas, { ate: proxima, valor: ultima?.valor ?? '' }] });
                  }}
                >
                  Acrescentar faixa
                </Botao>
                <p className="text-xs text-slate-500">Cada faixa começa onde a anterior termina (10,00 km fica na faixa "até 10"; 10,01 km, na seguinte). Acima da última, soma o "por km" de cada km a mais.</p>
              </div>
            )}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {!v.porFaixas && <Campo rotulo={`${nome}: taxa base (R$)`} inputMode="decimal" value={v.base} onChange={(e) => trocar(t, 'base', e.target.value)} />}
              <Campo rotulo={v.porFaixas ? 'Por km acima da última faixa (R$)' : 'Por km (R$)'} inputMode="decimal" value={v.porKm} onChange={(e) => trocar(t, 'porKm', e.target.value)} />
              {!v.porFaixas && <Campo rotulo="Km inclusos" inputMode="decimal" value={v.km} onChange={(e) => trocar(t, 'km', e.target.value)} />}
              <Campo rotulo="Taxa se cancelar após o aceite (R$)" inputMode="decimal" value={v.taxa} onChange={(e) => trocar(t, 'taxa', e.target.value)} />
              <Campo rotulo="Espera: tolerância (min)" inputMode="numeric" value={v.tolerancia} onChange={(e) => trocar(t, 'tolerancia', e.target.value)} />
              <Campo rotulo={`Espera: a cada ${ESPERA_BLOCO_MINUTOS} min (R$)`} inputMode="decimal" value={v.espera} onChange={(e) => trocar(t, 'espera', e.target.value)} />
              {t === 'ENTREGA' && <Campo rotulo="Por parada extra (R$)" inputMode="decimal" value={v.porParada} onChange={(e) => trocar(t, 'porParada', e.target.value)} />}
              <Campo rotulo="Parte do entregador na taxa (%)" inputMode="numeric" value={v.percentual} onChange={(e) => trocar(t, 'percentual', e.target.value)} />
            </div>
          </div>
        );
      })}
      <p className="text-xs text-slate-500">
        A taxa é base + km (ou a faixa de km) + paradas e coletas extras + adicionais (com o mínimo da plataforma); o entregador recebe a parte dele na taxa. Espera, volta à origem, taxa de cancelamento e extras são pagos em reais, inteiros. Espera: do "cheguei" até coletar ou entregar; passada a tolerância, cada {ESPERA_BLOCO_MINUTOS} min completos somam o valor do bloco (0 = espera não paga). Devolução à origem: metade da base mais o km da volta (com faixas, metade da faixa da volta).
      </p>
    </div>
  );
}
