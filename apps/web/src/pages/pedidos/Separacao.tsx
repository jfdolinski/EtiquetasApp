import { useEffect, useRef, useState, type ReactNode } from 'react';
import { conferidoDe, formatarCentavos, itemDoCodigo, progressoConferencia, type PedidoCompleto } from '@etiquetas/shared';
import { api } from '../../api';
import { Alerta, Botao } from '../../components/ui';

interface Props {
  pedido: PedidoCompleto;
  podeGerenciar: boolean;
  /** Quantidades a separar diferentes das do pedido (código → quantidade). */
  separar: Record<string, number>;
  mudarSeparar: (s: Record<string, number>) => void;
  atualizar: (p: PedidoCompleto) => void;
  observacaoDoItem: (item: PedidoCompleto['itens'][number]) => ReactNode;
  aoConcluir: () => void;
  aoPropor: () => void;
  concluindo: boolean;
}

/** Os produtos do pedido e, para quem está separando, a conferência pela leitura. */
export function Separacao({ pedido: p, podeGerenciar, separar, mudarSeparar, atualizar, observacaoDoItem, aoConcluir, aoPropor, concluindo }: Props) {
  const campo = useRef<HTMLInputElement>(null);
  const [codigo, setCodigo] = useState('');
  const [linha, setLinha] = useState(p.itens[0]?.codigo ?? '');
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const ativa = podeGerenciar && p.situacao === 'NOVO' && !!p.separacao?.minha && !p.aguardandoCliente;
  const item = p.itens.find((i) => i.codigo === linha) ?? p.itens[0];
  const aSeparar = (c: string, q: number) => separar[c] ?? q;
  const mudou = p.itens.some((i) => aSeparar(i.codigo, i.quantidade) !== i.quantidade);
  const progresso = progressoConferencia(p.itens, p.conferencia);
  const mostraConferido = p.situacao === 'NOVO' || progresso.conferidas > 0;
  const colunas = 3 + (ativa ? 1 : 0) + (mostraConferido ? 1 : 0);

  // O leitor manda um código atrás do outro: cada leitura espera a anterior, na ordem.
  const fila = useRef<Promise<void>>(Promise.resolve());
  const pendentes = useRef(0);
  const mandar = (caminho: string, corpo?: unknown) => {
    pendentes.current += 1;
    setOcupado(true);
    fila.current = fila.current.then(async () => {
      try {
        atualizar(await api<PedidoCompleto>(`/pedidos/${p.id}/separacao/${caminho}`, { metodo: 'POST', corpo }));
        setErro(null);
      } catch (e) {
        setErro((e as Error).message);
      } finally {
        pendentes.current -= 1;
        if (pendentes.current === 0) setOcupado(false);
      }
    });
  };

  useEffect(() => {
    if (ativa) campo.current?.focus();
  }, [ativa]);

  const quantidade = () => {
    if (!item) return;
    const t = window.prompt(`Quantos de ${item.nome} já foram conferidos? (o pedido tem ${item.quantidade})`, String(conferidoDe(item, p.conferencia)));
    campo.current?.focus();
    if (t === null) return;
    if (!/^\d+$/.test(t.trim())) return setErro('Quantidade inválida.');
    mandar('conferir', { codigo: item.codigo, quantidade: Number(t) });
  };
  const reiniciar = () => {
    if (!window.confirm('Zerar a conferência e as quantidades a separar deste pedido?')) return;
    mudarSeparar({});
    mandar('reiniciar');
    campo.current?.focus();
  };
  const ajustar = (para: number) => {
    if (!item) return;
    const { [item.codigo]: _antes, ...resto } = separar;
    const q = Math.min(999, Math.max(0, para));
    mudarSeparar(q === item.quantidade ? resto : { ...separar, [item.codigo]: q });
    campo.current?.focus();
  };

  // Atalhos só enquanto a separação é de quem está na tela.
  const teclas = useRef({ quantidade, reiniciar });
  teclas.current = { quantidade, reiniciar };
  useEffect(() => {
    if (!ativa) return;
    const tecla = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.shiftKey || e.altKey || document.querySelector('[role="dialog"]')) return;
      const k = e.key.toLowerCase();
      if (k !== 'q' && k !== 'r') return;
      e.preventDefault();
      if (k === 'q') teclas.current.quantidade();
      else teclas.current.reiniciar();
    };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [ativa]);

  const aoEnter = () => {
    const lido = codigo.trim();
    if (lido) {
      setCodigo('');
      const n = itemDoCodigo(p.itens, lido);
      if (n) setLinha(n.codigo);
      mandar('conferir', { codigo: lido });
    } else if (progresso.completa && !ocupado && !mudou && !concluindo) aoConcluir();
  };

  return (
    <section className="space-y-3" data-testid="separacao">
      {ativa && (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            aoEnter();
          }}
        >
          <label className="min-w-56 flex-1">
            <span className="mb-1 block text-sm font-medium text-slate-700">Código de barras ou código do produto</span>
            <input ref={campo} autoComplete="off" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-base focus:border-blue-600 focus:outline-none" value={codigo} onChange={(e) => setCodigo(e.target.value)} />
          </label>
          <p className={`pb-2 font-display text-sm font-bold ${progresso.completa ? 'text-emerald-700' : 'text-slate-700'}`} data-testid="progresso">
            Conferido {progresso.conferidas} de {progresso.total}
          </p>
        </form>
      )}
      {erro && <Alerta>{erro}</Alerta>}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-slate-500">
            <tr>
              <th className="py-1 pl-2 font-medium">Código</th>
              <th className="py-1 font-medium">Produto</th>
              <th className="py-1 pl-2 text-right font-medium">Pedido</th>
              {ativa && <th className="py-1 pl-2 text-right font-medium">Separar</th>}
              {mostraConferido && <th className="py-1 pl-2 text-right font-medium">Conferido</th>}
              <th className="py-1 pr-2 pl-2 text-right font-medium">Total</th>
            </tr>
          </thead>
          <tbody>
            {p.itens.map((i) => {
              const conferido = conferidoDe(i, p.conferencia);
              const sep = aSeparar(i.codigo, i.quantidade);
              const escolhida = ativa && item?.codigo === i.codigo;
              return (
                <tr key={i.codigo} data-testid="item-separacao" aria-selected={ativa ? escolhida : undefined} onClick={() => ativa && setLinha(i.codigo)} className={`border-t border-slate-100 align-top ${ativa ? 'cursor-pointer' : ''} ${escolhida ? 'bg-blue-50' : ''}`}>
                  <td className="py-1.5 pr-3 pl-2 text-xs text-slate-500">{i.codigo}</td>
                  <td className="py-1.5">
                    {i.nome}{' '}
                    <span className="text-xs text-slate-400">
                      {i.codigoBarras && i.codigoBarras !== i.codigo ? `${i.codigoBarras}, ` : ''}
                      {formatarCentavos(i.precoCentavos)}
                    </span>
                    {observacaoDoItem(i)}
                  </td>
                  <td className="py-1.5 text-right tabular-nums">{i.quantidade}</td>
                  {ativa && <td className={`py-1.5 text-right tabular-nums ${sep !== i.quantidade ? 'font-bold text-amber-700' : ''}`}>{sep}</td>}
                  {mostraConferido && (
                    <td className={`py-1.5 text-right tabular-nums ${conferido === i.quantidade ? 'font-semibold text-emerald-700' : 'text-slate-500'}`}>
                      {conferido === i.quantidade ? '✓ ' : ''}
                      {conferido}
                    </td>
                  )}
                  <td className="py-1.5 pr-2 text-right tabular-nums">{formatarCentavos(i.precoCentavos * i.quantidade)}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <Total rotulo="Produtos" valor={formatarCentavos(p.totais.subtotalCentavos)} colunas={colunas} primeira />
            <Total rotulo="Entrega" valor={formatarCentavos(p.totais.taxaCentavos)} colunas={colunas} />
            {p.totais.descontoCentavos > 0 && <Total rotulo="Desconto" valor={`-${formatarCentavos(p.totais.descontoCentavos)}`} colunas={colunas} />}
            <Total rotulo="Total" valor={formatarCentavos(p.totais.totalCentavos)} colunas={colunas} forte />
          </tfoot>
        </table>
      </div>
      {ativa && item && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Botao variante="secundario" onClick={() => ajustar(aSeparar(item.codigo, item.quantidade) - 1)}>Menos um</Botao>
            <Botao variante="secundario" onClick={() => ajustar(aSeparar(item.codigo, item.quantidade) + 1)}>Mais um</Botao>
            <Botao variante="secundario" onClick={() => ajustar(0)}>Tirar o item</Botao>
            <Botao variante="secundario" onClick={quantidade}>Quantidade (Ctrl+Q)</Botao>
            <Botao variante="secundario" onClick={reiniciar}>Reiniciar (Ctrl+R)</Botao>
          </div>
          {mudou && <p className="text-sm text-amber-700">A quantidade a separar está diferente do pedido: o cliente precisa aceitar antes de concluir.</p>}
          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-200 pt-3">
            <span className="mr-auto text-xs text-slate-500">Enter confere e, com tudo conferido, conclui. Esc fecha.</span>
            {mudou ? (
              <Botao onClick={aoPropor}>Enviar alteração ao cliente</Botao>
            ) : (
              <Botao disabled={concluindo || ocupado || (p.exigirConferencia && !progresso.completa)} title={p.exigirConferencia && !progresso.completa ? 'Confira todos os produtos para concluir.' : undefined} onClick={aoConcluir}>
                Concluir separação
              </Botao>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function Total({ rotulo, valor, colunas, primeira = false, forte = false }: { rotulo: string; valor: string; colunas: number; primeira?: boolean; forte?: boolean }) {
  return (
    <tr className={`${primeira ? 'border-t border-slate-200' : ''} ${forte ? 'font-bold' : ''}`}>
      <td colSpan={colunas} className={`text-right ${primeira ? 'pt-2' : ''}`}>{rotulo}</td>
      <td className={`pr-2 text-right tabular-nums ${primeira ? 'pt-2' : ''}`}>{valor}</td>
    </tr>
  );
}
