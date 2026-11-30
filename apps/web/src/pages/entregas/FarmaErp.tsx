import { useEffect, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { lerAvisoDoFarmaerp, problemaNaConfigFarmaerp, problemaNoWebhook, type ConfigFarmaerp, type PainelFarmaerp } from '@etiquetas/shared';
import { api } from '../../api';
import { Alerta, Botao, Campo, formatarData, Modal, Selo } from '../../components/ui';

/** Endereço que vai no FLOW_URL do FarmaERP: a API deste Flow, sem barra no fim. */
const enderecoDaApi = () => `${window.location.origin}/api`;

/** O que dizer sobre a última chamada recusada do FarmaERP. */
function explicarRecusa(status: number): string {
  if (status === 403) return 'O Flow recusou a última chamada (403): o CNPJ cadastrado no FarmaERP não é o desta empresa, ou a empresa está desativada.';
  if (status === 429) return 'O FarmaERP fez chamadas demais em um minuto (429). Ele tenta de novo sozinho.';
  if (status === 422) return 'O FarmaERP mandou dados que o Flow não entendeu (422), como um endereço vazio. Confira a venda no FarmaERP.';
  if (status === 404) return 'O FarmaERP procurou uma entrega ou pedido que não existe nesta empresa (404).';
  return `A última chamada do FarmaERP deu erro (${status}).`;
}

/**
 * Integração com o FarmaERP (ERP de farmácia): esta empresa é uma filial de lá. A tela é um passo a
 * passo, com a situação de cada passo, para quem não é técnico conseguir ligar sozinho.
 */
export function FarmaErp() {
  const cliente = useQueryClient();
  const painel = useQuery({ queryKey: ['farmaerp'], queryFn: () => api<PainelFarmaerp>('/entregas/farmaerp'), refetchInterval: 15_000 });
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
  // Chamadas do FarmaERP desde a chave atual (as de antes eram de outra chave).
  const desdeAChave = p?.chamadas.filter((c) => !p.chaveEm || c.em >= p.chaveEm) ?? [];
  const conectou = desdeAChave.find((c) => c.status < 300);
  const recusa = desdeAChave[0] && desdeAChave[0].status >= 400 ? desdeAChave[0] : null;
  const avisosOk = !!p?.config.filialId && !!(p.config.apiUrl || p.apiUrlPadrao);

  return (
    <section className="space-y-5 rounded-lg border border-slate-200 bg-white px-4 py-4" data-testid="farmaerp">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-base font-semibold">FarmaERP</h2>
        {p && (p.ligada ? <Selo cor="verde">Ligada</Selo> : <Selo cor="cinza">Desligada</Selo>)}
      </div>
      <p className="max-w-3xl text-sm text-slate-600">
        Use se esta empresa é uma filial no FarmaERP. Depois de ligada, as vendas do balcão marcadas como entrega chegam em <strong>Pedidos do ERP</strong> e seguem para o entregador, e os pedidos feitos no Flow aparecem no caixa da filial como orçamento. Siga os passos na ordem; cada um fica verde quando está certo.
      </p>
      {painel.error && <Alerta>{painel.error.message}</Alerta>}
      {p && (
        <ol className="space-y-5">
          <Passo n={1} titulo="Gere a chave desta filial" feito={p.ligada}>
            {p.ligada ? (
              <p className="text-slate-600">
                Chave gerada em {p.chaveEm ? formatarData(p.chaveEm) : '—'} (começa com <code className="text-xs">{p.prefixo}</code>). Se você perdeu a chave, gere outra: a atual deixa de valer na hora e a nova precisa ir para o FarmaERP.
              </p>
            ) : (
              <p className="text-slate-600">A chave aparece uma vez só. Deixe o FarmaERP aberto para colar em seguida.</p>
            )}
            <div className="flex flex-wrap gap-2">
              <Botao onClick={() => (!p.ligada || confirm('Gerar outra chave? A atual deixa de valer na hora, e o FarmaERP precisa receber a nova.')) && gerar.mutate()} disabled={gerar.isPending} variante={p.ligada ? 'secundario' : undefined}>
                {gerar.isPending ? 'Gerando…' : p.ligada ? 'Gerar outra chave' : 'Gerar a chave'}
              </Botao>
            </div>
            {gerar.error && <Alerta>{gerar.error.message}</Alerta>}
          </Passo>

          <Passo n={2} titulo="Cadastre a chave no FarmaERP" feito={!!conectou && !recusa}>
            <p className="text-slate-600">Na retaguarda do FarmaERP, na tela de integração da filial, preencha:</p>
            <ul className="list-disc space-y-1 pl-5 text-slate-700">
              <li>
                <strong>Chave:</strong> a que apareceu no passo 1.
              </li>
              <li className="space-y-1">
                <span>
                  <strong>Endereço do Flow</strong> (FLOW_URL):
                </span>
                <Copiar valor={enderecoDaApi()} testid="flow-url-passo" />
              </li>
              <li>
                <strong>Filial:</strong> só a de CNPJ <strong data-testid="cnpj-farmaerp">{p.cnpj}</strong>. Com outro CNPJ, o Flow recusa.
              </li>
            </ul>
            <p className="text-slate-600">Depois, use o botão de testar a conexão do FarmaERP. Esta tela se atualiza sozinha.</p>
            {!p.ligada ? null : recusa ? (
              <Alerta tipo="aviso">{explicarRecusa(recusa.status)}</Alerta>
            ) : conectou ? (
              <p className="text-green-700" data-testid="farmaerp-conectou">
                ✓ O FarmaERP se conectou em {formatarData(conectou.em)}.
              </p>
            ) : (
              <p className="text-amber-700">Esperando o FarmaERP se conectar com a chave atual. Se você já testou lá e nada mudou aqui, a chave colada não é a atual: gere outra e cole de novo.</p>
            )}
          </Passo>

          <ConfigForm painel={p} aoSalvar={guardar} feito={avisosOk} />

          {p.ligada && (
            <li className="space-y-2 text-sm">
              <p className="text-slate-600">
                Avisos dos últimos 7 dias: {p.avisos.entregues} entregues{p.avisos.tentando ? `, ${p.avisos.tentando} tentando de novo` : ''}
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
              <Botao variante="secundario" onClick={() => confirm('Desligar o FarmaERP? A chave deixa de valer na hora e as vendas param de chegar.') && desligar.mutate()} disabled={desligar.isPending}>
                Desligar
              </Botao>
              {desligar.error && <Alerta>{desligar.error.message}</Alerta>}
            </li>
          )}
        </ol>
      )}
      {chave && (
        <Modal titulo="Chave desta filial" aberto aoFechar={() => setChave(null)}>
          <div className="space-y-4 text-sm">
            <Alerta tipo="aviso">Copie agora: a chave não aparece de novo. Cole só na retaguarda do FarmaERP, nunca em conversa, e-mail ou print.</Alerta>
            <p>
              Cadastre só na filial de CNPJ <strong>{p?.cnpj}</strong>.
            </p>
            <div className="space-y-1">
              <div className="text-xs font-semibold text-slate-600">Chave da filial</div>
              <Copiar valor={chave} testid="chave-farmaerp" />
            </div>
            <div className="space-y-1">
              <div className="text-xs font-semibold text-slate-600">Endereço do Flow (FLOW_URL)</div>
              <Copiar valor={enderecoDaApi()} testid="flow-url" />
            </div>
            <Botao onClick={() => setChave(null)}>Já copiei</Botao>
          </div>
        </Modal>
      )}
    </section>
  );
}

function Passo({ n, titulo, feito, children }: { n: number; titulo: string; feito: boolean; children: ReactNode }) {
  return (
    <li className="flex gap-3 text-sm" data-testid={`passo-farmaerp-${n}`} data-feito={feito ? 'sim' : 'nao'}>
      <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full font-display text-sm font-semibold ${feito ? 'bg-green-600 text-white' : 'bg-slate-200 text-slate-700'}`} aria-label={feito ? 'Feito' : `Passo ${n}`}>
        {feito ? '✓' : n}
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        <h3 className="font-semibold text-slate-800">{titulo}</h3>
        {children}
      </div>
    </li>
  );
}

function Copiar({ valor, testid }: { valor: string; testid: string }) {
  const [copiado, setCopiado] = useState(false);
  return (
    <div className="flex gap-2">
      <code className="flex-1 break-all rounded bg-slate-100 px-2 py-1.5 text-xs" data-testid={testid}>
        {valor}
      </code>
      <Botao variante="secundario" onClick={() => void navigator.clipboard?.writeText(valor).then(() => setCopiado(true))}>
        {copiado ? 'Copiado' : 'Copiar'}
      </Botao>
    </div>
  );
}

/** Passos 3 e 4: o texto do aviso que o FarmaERP mostra (o Flow tira o ID da filial dele) e a chamada automática. */
function ConfigForm({ painel: p, aoSalvar, feito }: { painel: PainelFarmaerp; aoSalvar: (p: PainelFarmaerp) => void; feito: boolean }) {
  const inicial = p.config;
  const [texto, setTexto] = useState(inicial.filialId ?? '');
  const [apiUrl, setApiUrl] = useState(inicial.apiUrl ?? '');
  const [chamar, setChamar] = useState(inicial.chamarAutomatico);
  useEffect(() => {
    setTexto(inicial.filialId ?? '');
    setApiUrl(inicial.apiUrl ?? '');
    setChamar(inicial.chamarAutomatico);
  }, [inicial.filialId, inicial.apiUrl, inicial.chamarAutomatico]);
  const lido = lerAvisoDoFarmaerp(texto);
  // O endereço que veio no texto colado vale; senão, o digitado; senão, o da plataforma.
  const apiInformada = (lido.apiUrl ?? apiUrl.trim()) || null;
  const pedeEndereco = !p.apiUrlPadrao || !!inicial.apiUrl;
  const corpo: ConfigFarmaerp = { filialId: texto.trim() ? (lido.filialId ?? texto.trim()) : null, apiUrl: texto.trim() ? apiInformada : null, chamarAutomatico: chamar };
  const problema = problemaNaConfigFarmaerp(corpo, p.apiUrlPadrao) ?? problemaNoWebhook(corpo.apiUrl)?.replace('do aviso', 'da API do FarmaERP') ?? null;
  const salvar = useMutation({ mutationFn: () => api<PainelFarmaerp>('/entregas/farmaerp', { metodo: 'PUT', corpo }), onSuccess: aoSalvar });
  const mudou = corpo.filialId !== inicial.filialId || (corpo.apiUrl ?? null) !== (inicial.apiUrl ?? null) || chamar !== inicial.chamarAutomatico;
  return (
    <>
      <Passo n={3} titulo="Ligue os avisos para o FarmaERP" feito={feito && !mudou}>
        <p className="text-slate-600">
          No FarmaERP, a tela de integração da filial mostra uma frase como <em>“Aviso do Flow para esta filial: /integrations/flow/branches/…/webhook”</em>. Copie a frase inteira e cole abaixo: o Flow tira dela o que precisa. Com isso, o FarmaERP fica sabendo na hora quando o entregador aceita, sai e entrega, e quando chega pedido novo.
        </p>
        <Campo rotulo="Texto do aviso que o FarmaERP mostra" value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Aviso do Flow para esta filial: /integrations/flow/branches/…/webhook" />
        {texto.trim() && (lido.filialId ? <p className="text-green-700">✓ Filial reconhecida: <code className="text-xs">{lido.filialId}</code></p> : null)}
        {pedeEndereco && (
          <Campo
            rotulo="Endereço da API do FarmaERP"
            value={lido.apiUrl ?? apiUrl}
            onChange={(e) => setApiUrl(e.target.value)}
            disabled={!!lido.apiUrl}
            placeholder={p.apiUrlPadrao ?? 'https://...'}
          />
        )}
        {pedeEndereco && !p.apiUrlPadrao && <p className="text-xs text-slate-500">O endereço da API não aparece na frase do aviso: peça a quem cuida do FarmaERP (começa com https://).</p>}
      </Passo>
      <Passo n={4} titulo="Escolha quem chama o entregador" feito>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1" checked={chamar} onChange={(e) => setChamar(e.target.checked)} />
          <span>
            Chamar o entregador sozinho quando a venda chegar, pelas regras do Direcionamento. Desmarcado, a venda espera em <strong>Pedidos do ERP</strong> para alguém chamar.
          </span>
        </label>
        {texto.trim() && problema && <Alerta tipo="aviso">{problema}</Alerta>}
        {salvar.error && <Alerta>{salvar.error.message}</Alerta>}
        {salvar.isSuccess && !mudou && <Alerta tipo="info">Salvo.</Alerta>}
        <Botao onClick={() => salvar.mutate()} disabled={(!!texto.trim() && !!problema) || salvar.isPending || !mudou}>
          {salvar.isPending ? 'Salvando…' : 'Salvar'}
        </Botao>
      </Passo>
    </>
  );
}
