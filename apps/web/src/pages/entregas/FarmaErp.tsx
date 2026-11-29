import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { problemaNaConfigFarmaerp, problemaNoWebhook, type ConfigFarmaerp, type PainelFarmaerp } from '@etiquetas/shared';
import { api } from '../../api';
import { Alerta, Botao, Campo, formatarData, Modal, Selo } from '../../components/ui';

/** Endereço que vai no FLOW_URL do FarmaERP: a API deste Flow, sem barra no fim. */
const enderecoDaApi = () => `${window.location.origin}/api`;

/**
 * Integração com o FarmaERP (ERP de farmácia): esta empresa é uma filial de lá. A chave liga as
 * vendas do balcão com entrega às Entregas e manda os pedidos do Flow para o caixa como orçamento.
 */
export function FarmaErp() {
  const cliente = useQueryClient();
  const painel = useQuery({ queryKey: ['farmaerp'], queryFn: () => api<PainelFarmaerp>('/entregas/farmaerp'), refetchInterval: 30_000 });
  const guardar = (p: PainelFarmaerp) => cliente.setQueryData(['farmaerp'], p);
  const [chave, setChave] = useState<string | null>(null);
  const gerar = useMutation({
    mutationFn: () => api<{ chave: string; painel: PainelFarmaerp }>('/entregas/farmaerp/chave', { metodo: 'POST' }),
    onSuccess: (r) => {
      guardar(r.painel);
      setChave(r.chave);
    },
  });
  const desligar = useMutation({ mutationFn: () => api<PainelFarmaerp>('/entregas/farmaerp/desligar', { metodo: 'POST' }), onSuccess: guardar });
  const p = painel.data;

  return (
    <section className="space-y-4 rounded-lg border border-slate-200 bg-white px-4 py-3" data-testid="farmaerp">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-base font-semibold">FarmaERP</h2>
        {p && (p.ligada ? <Selo cor="verde">Ligada</Selo> : <Selo cor="cinza">Desligada</Selo>)}
      </div>
      <p className="max-w-3xl text-sm text-slate-600">
        Se esta empresa é uma filial no FarmaERP, ligue as duas pontas: as vendas do balcão marcadas como entrega chegam aqui em Pedidos do ERP e seguem para o entregador, e os pedidos feitos no Flow descem para o caixa da filial como orçamento.
      </p>
      {painel.error && <Alerta>{painel.error.message}</Alerta>}
      {p && (
        <>
          <div className="space-y-2 text-sm">
            <p>
              <strong>1.</strong> Gere a chave desta filial e cadastre na retaguarda do FarmaERP, com o endereço do Flow: <code className="rounded bg-slate-100 px-1">{enderecoDaApi()}</code>
            </p>
            <p className="text-slate-600">
              CNPJ desta empresa: <strong data-testid="cnpj-farmaerp">{p.cnpj}</strong>. Cadastre a chave só na filial com esse CNPJ: o FarmaERP manda o CNPJ da filial junto com a chave, e o Flow recusa se não for o mesmo.
            </p>
            {p.ligada && (
              <p className="text-slate-600">
                Chave atual: <code className="text-xs">{p.prefixo}…</code>, gerada em {p.chaveEm ? formatarData(p.chaveEm) : '—'}. Gerar outra corta a atual na hora.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Botao onClick={() => (!p.ligada || confirm('Gerar outra chave? A atual deixa de valer na hora, e o FarmaERP precisa receber a nova.')) && gerar.mutate()} disabled={gerar.isPending}>
                {gerar.isPending ? 'Gerando…' : p.ligada ? 'Gerar outra chave' : 'Gerar a chave'}
              </Botao>
              {p.ligada && (
                <Botao variante="secundario" onClick={() => confirm('Desligar o FarmaERP? A chave deixa de valer na hora.') && desligar.mutate()} disabled={desligar.isPending}>
                  Desligar
                </Botao>
              )}
            </div>
            {(gerar.error ?? desligar.error) && <Alerta>{(gerar.error ?? desligar.error)!.message}</Alerta>}
          </div>
          <ConfigForm inicial={p.config} aoSalvar={guardar} />
          {p.ligada && (
            <div className="space-y-2 text-sm">
              <p className="text-slate-600">
                Avisos (7 dias): {p.avisos.entregues} entregues{p.avisos.tentando ? `, ${p.avisos.tentando} tentando de novo` : ''}
                {p.avisos.desistiu ? `, ${p.avisos.desistiu} sem resposta em 24 h` : ''}.
                {p.avisos.ultimoErro && <span className="block text-xs text-amber-800">Último problema: {p.avisos.ultimoErro}</span>}
              </p>
              <details>
                <summary className="cursor-pointer text-blue-700">Últimas chamadas do FarmaERP ({p.chamadas.length})</summary>
                <ul className="mt-1 space-y-0.5 text-xs text-slate-600" data-testid="chamadas-farmaerp">
                  {p.chamadas.map((c, i) => (
                    <li key={i}>
                      {formatarData(c.em)} · {c.metodo} {c.rota.replace(/^\/api/, '')} · <span className={c.status < 300 ? 'text-green-700' : 'text-red-700'}>{c.status}</span>
                    </li>
                  ))}
                </ul>
              </details>
            </div>
          )}
        </>
      )}
      {chave && (
        <Modal titulo="Chave da filial" aberto aoFechar={() => setChave(null)}>
          <div className="space-y-4 text-sm">
            <Alerta tipo="aviso">Copie agora: a chave não aparece de novo. Cadastre na retaguarda do FarmaERP, nunca em lugar público.</Alerta>
            <p>
              Cadastre só na filial de CNPJ <strong>{painel.data?.cnpj}</strong>. Com outro CNPJ, o Flow recusa as chamadas.
            </p>
            <Copiar rotulo="Chave da filial" valor={chave} testid="chave-farmaerp" />
            <Copiar rotulo="Endereço do Flow (FLOW_URL)" valor={enderecoDaApi()} testid="flow-url" />
            <Botao onClick={() => setChave(null)}>Já copiei</Botao>
          </div>
        </Modal>
      )}
    </section>
  );
}

function Copiar({ rotulo, valor, testid }: { rotulo: string; valor: string; testid: string }) {
  const [copiado, setCopiado] = useState(false);
  return (
    <div className="space-y-1">
      <div className="text-xs font-semibold text-slate-600">{rotulo}</div>
      <div className="flex gap-2">
        <code className="flex-1 break-all rounded bg-slate-100 px-2 py-1.5 text-xs" data-testid={testid}>
          {valor}
        </code>
        <Botao variante="secundario" onClick={() => void navigator.clipboard?.writeText(valor).then(() => setCopiado(true))}>
          {copiado ? 'Copiado' : 'Copiar'}
        </Botao>
      </div>
    </div>
  );
}

function ConfigForm({ inicial, aoSalvar }: { inicial: ConfigFarmaerp; aoSalvar: (p: PainelFarmaerp) => void }) {
  const [filialId, setFilialId] = useState(inicial.filialId ?? '');
  const [apiUrl, setApiUrl] = useState(inicial.apiUrl ?? '');
  const [chamar, setChamar] = useState(inicial.chamarAutomatico);
  useEffect(() => {
    setFilialId(inicial.filialId ?? '');
    setApiUrl(inicial.apiUrl ?? '');
    setChamar(inicial.chamarAutomatico);
  }, [inicial.filialId, inicial.apiUrl, inicial.chamarAutomatico]);
  const corpo: ConfigFarmaerp = { filialId: filialId.trim() || null, apiUrl: apiUrl.trim() || null, chamarAutomatico: chamar };
  const problema = problemaNaConfigFarmaerp(corpo) ?? problemaNoWebhook(corpo.apiUrl)?.replace('do aviso', 'da API do FarmaERP') ?? null;
  const salvar = useMutation({ mutationFn: () => api<PainelFarmaerp>('/entregas/farmaerp', { metodo: 'PUT', corpo }), onSuccess: aoSalvar });
  return (
    <div className="space-y-3 text-sm">
      <p>
        <strong>2.</strong> Para o FarmaERP saber na hora o que acontece com cada entrega e cada pedido novo, informe os dois campos abaixo (o FarmaERP mostra). Sem eles, a filial só não recebe os avisos.
      </p>
      <div className="grid gap-3 md:grid-cols-2">
        <Campo rotulo="ID da filial no FarmaERP" value={filialId} onChange={(e) => setFilialId(e.target.value)} placeholder="00000000-0000-0000-0000-000000000000" />
        <Campo rotulo="Endereço da API do FarmaERP" value={apiUrl} onChange={(e) => setApiUrl(e.target.value)} placeholder="https://..." />
      </div>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={chamar} onChange={(e) => setChamar(e.target.checked)} /> Chamar o entregador sozinho quando a venda chegar (pelas regras do Direcionamento)
      </label>
      {(filialId || apiUrl) && problema && <Alerta tipo="aviso">{problema}</Alerta>}
      {salvar.error && <Alerta>{salvar.error.message}</Alerta>}
      {salvar.isSuccess && <Alerta tipo="info">Salvo.</Alerta>}
      <Botao variante="secundario" onClick={() => salvar.mutate()} disabled={!!problema || salvar.isPending}>
        {salvar.isPending ? 'Salvando…' : 'Salvar'}
      </Botao>
    </div>
  );
}
