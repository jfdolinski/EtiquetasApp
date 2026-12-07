import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  caminhoCatalogo,
  centavosDe,
  FASES_PEDIDO,
  MAX_PRAZO_FASE,
  ROTULO_FASE,
  separacaoVigente,
  type ConfigSeparacao,
  type FasePedido,
  COLUNAS_CATALOGO_FARMAERP,
  COLUNAS_PRODUTO_FARMAERP,
  type FontePedidos,
  colunasSugeridasPedidos,
  MAX_CAMPOS_DETALHE,
  CONFIG_VENDAS_PADRAO,
  MAX_DESCONTO_VENDEDOR_PERCENTUAL,
  type ConfigVendas,
  rotuloSugerido,
  pontoDoTexto,
  textoDoPonto,
  DIAS_SEMANA,
  DURACOES_FAIXA,
  formatarCentavos,
  LIMITES_PEDIDOS,
  MAX_PERIODOS_POR_DIA,
  MODALIDADES_ENTREGA,
  problemaNaConfigPedidos,
  problemaNoHorario,
  problemaNosPrazosPedidos,
  ROTULO_MODALIDADE,
  ROTULO_SITUACAO_CATALOGO,
  type CampoDetalhe,
  type ColunasCatalogo,
  type ConfigPedidos,
  type ConfiguracaoPedidosResumo,
  type ConsultaParaPedidos,
  type HorarioFuncionamento,
  type ModalidadeEntrega,
  type PreviaCatalogo,
  type SalvarConfiguracaoPedidos,
  type SituacaoCatalogo,
  type VinculoCatalogo,
  VINCULOS_CATALOGO,
} from '@etiquetas/shared';
import { api } from '../../api';
import { useAuth } from '../../auth';
import { Link } from 'react-router';
import { Alerta, Botao, Campo, Selecao, Selo, formatarData } from '../../components/ui';

const COR_SITUACAO: Record<SituacaoCatalogo, 'verde' | 'amarelo' | 'vermelho' | 'cinza'> = {
  DESLIGADO: 'cinza',
  SEM_DADOS: 'vermelho',
  DADOS_VENCIDOS: 'vermelho',
  NO_AR: 'verde',
};

const COLUNAS: { chave: keyof ColunasCatalogo; rotulo: string; obrigatoria?: boolean; ajuda?: string }[] = [
  { chave: 'colunaCodigo', rotulo: 'Código do produto', obrigatoria: true },
  { chave: 'colunaNome', rotulo: 'Nome', obrigatoria: true },
  { chave: 'colunaPreco', rotulo: 'Preço', obrigatoria: true },
  { chave: 'colunaPrecoDe', rotulo: 'Preço anterior', ajuda: 'Aparece riscado quando é maior que o preço.' },
  { chave: 'colunaUnidade', rotulo: 'Unidade', ajuda: 'Como kg, un ou cx.' },
  { chave: 'colunaCategoria', rotulo: 'Categoria', ajuda: 'Vira as abas do catálogo.' },
  { chave: 'colunaEstoque', rotulo: 'Estoque', ajuda: 'Só aparece quem tem estoque, e o cliente não pede mais do que há.' },
  { chave: 'colunaCodigoBarras', rotulo: 'Código de barras', ajuda: 'Para as fotos e a folha de lançamento. Sem ela, vale o código.' },
];

/** O formulário guarda o dinheiro como o texto digitado; vira centavos só ao conferir e salvar. */
interface Formulario {
  ativo: boolean;
  fonte: FontePedidos;
  consultaId: string;
  colunas: ColunasCatalogo;
  comFotos: boolean;
  dadosDoCatalogo: boolean;
  minimo: string;
  modalidades: Record<ModalidadeEntrega, { ativa: boolean; preco: string }>;
  porDistancia: boolean;
  somenteLocalizacao: boolean;
  semPonto: string;
  mensagem: string;
  enderecoRetirada: string;
  /** Como digitado: "-23.55, -46.63" ou o link do Google Maps. */
  localRetirada: string;
  whatsappLoja: string;
  intervalo: string;
  validade: string;
  horario: HorarioFuncionamento;
  agDias: string;
  agDuracao: number;
  impressoraFolhaId: string;
  camposDetalhe: CampoDetalhe[];
  vendas: ConfigVendas;
  exigirConferencia: boolean;
  /** Minutos como digitados; vazio = sem limite. */
  prazos: Record<FasePedido, string>;
  /** Como digitado; vazio vale 0. */
  descontoVendedor: string;
}

const reais = (c: number) => (c / 100).toFixed(2).replace('.', ',');

function formularioDe(c: ConfiguracaoPedidosResumo): Formulario {
  const { config: k } = c;
  return {
    ativo: c.ativo,
    fonte: c.fonte ?? 'CONSULTA',
    consultaId: c.consultaId ?? '',
    colunas: c.fonte === 'FARMAERP' ? COLUNAS_CATALOGO_FARMAERP : { colunaCodigo: k.colunaCodigo, colunaNome: k.colunaNome, colunaPreco: k.colunaPreco, colunaPrecoDe: k.colunaPrecoDe, colunaUnidade: k.colunaUnidade, colunaCategoria: k.colunaCategoria, colunaEstoque: k.colunaEstoque, colunaCodigoBarras: k.colunaCodigoBarras },
    comFotos: k.comFotos,
    dadosDoCatalogo: k.dadosDoCatalogo ?? false,
    minimo: k.pedidoMinimoCentavos ? reais(k.pedidoMinimoCentavos) : '',
    modalidades: Object.fromEntries(MODALIDADES_ENTREGA.map((m) => [m, { ativa: k.modalidades[m].ativa, preco: reais(k.modalidades[m].precoCentavos) }])) as Formulario['modalidades'],
    porDistancia: k.taxaPorDistancia?.ativa ?? false,
    somenteLocalizacao: k.somenteLocalizacao ?? false,
    semPonto: reais(k.taxaPorDistancia?.semPontoCentavos ?? 0),
    mensagem: k.mensagem,
    enderecoRetirada: k.enderecoRetirada,
    localRetirada: textoDoPonto(k.localRetirada ?? null),
    whatsappLoja: k.whatsappLoja ?? '',
    intervalo: String(c.intervaloMinutos),
    validade: String(c.validadeMinutos),
    horario: c.horario,
    agDias: String(k.agendamento?.dias ?? 7),
    agDuracao: k.agendamento?.duracaoMinutos ?? 120,
    impressoraFolhaId: k.impressoraFolhaId ?? '',
    camposDetalhe: k.camposDetalhe ?? [],
    vendas: { ...CONFIG_VENDAS_PADRAO, ...(k.vendas ?? {}) },
    exigirConferencia: separacaoVigente(k.separacao).exigirConferencia,
    prazos: Object.fromEntries(FASES_PEDIDO.map((x) => [x, String(separacaoVigente(k.separacao).prazos[x] ?? '')])) as Formulario['prazos'],
    descontoVendedor: String(k.vendas?.descontoMaximoPercentual ?? 0),
  };
}

/** Dinheiro vazio vale zero; texto que não é número vira -1, e a conferência recusa. */
const centavosDoCampo = (t: string) => (t.trim() === '' ? 0 : (centavosDe(t.trim()) ?? -1));

function corpoDe(f: Formulario): SalvarConfiguracaoPedidos {
  const config: ConfigPedidos = {
    ...f.colunas,
    comFotos: f.comFotos,
    dadosDoCatalogo: f.dadosDoCatalogo,
    pedidoMinimoCentavos: f.minimo.trim() ? centavosDoCampo(f.minimo) : null,
    modalidades: Object.fromEntries(MODALIDADES_ENTREGA.map((m) => [m, { ativa: f.modalidades[m].ativa, precoCentavos: f.modalidades[m].ativa ? centavosDoCampo(f.modalidades[m].preco) : 0 }])) as ConfigPedidos['modalidades'],
    taxaPorDistancia: { ativa: f.porDistancia, semPontoCentavos: f.porDistancia ? centavosDoCampo(f.semPonto) : 0 },
    somenteLocalizacao: f.somenteLocalizacao,
    mensagem: f.mensagem,
    enderecoRetirada: f.enderecoRetirada,
    localRetirada: pontoDoTexto(f.localRetirada),
    whatsappLoja: f.whatsappLoja.replace(/\D/g, ''),
    agendamento: { dias: Number(f.agDias), duracaoMinutos: f.agDuracao },
    impressoraFolhaId: f.impressoraFolhaId || null,
    camposDetalhe: f.camposDetalhe.map((d) => ({ coluna: d.coluna, rotulo: d.rotulo.trim() })),
    vendas: { ...f.vendas, descontoMaximoPercentual: f.descontoVendedor.trim() === '' ? 0 : Number(f.descontoVendedor.trim().replace(',', '.')) },
    separacao: { exigirConferencia: f.exigirConferencia, prazos: Object.fromEntries(FASES_PEDIDO.map((x) => [x, f.prazos[x].trim() === '' ? null : Number(f.prazos[x])])) as ConfigSeparacao['prazos'] },
  };
  return { ativo: f.ativo, fonte: f.fonte, consultaId: f.fonte === 'FARMAERP' ? '' : f.consultaId, config, intervaloMinutos: Number(f.intervalo), validadeMinutos: Number(f.validade), horario: f.horario };
}

export function ConfigurarPedidos() {
  const { empresaId } = useAuth();
  const cliente = useQueryClient();
  const chave = ['pedidos-configuracao', empresaId];
  const { data: atual, error } = useQuery({ queryKey: chave, queryFn: () => api<ConfiguracaoPedidosResumo>('/pedidos/configuracao') });
  const { data: impressoras = [] } = useQuery({ queryKey: ['pedidos-impressoras', empresaId], queryFn: () => api<{ id: string; nome: string }[]>('/pedidos/configuracao/impressoras') });
  const { data: consultas = [] } = useQuery({ queryKey: ['pedidos-consultas', empresaId], queryFn: () => api<ConsultaParaPedidos[]>('/pedidos/configuracao/consultas') });
  const [f, setF] = useState<Formulario | null>(null);
  const [mensagem, setMensagem] = useState<string | null>(null);

  useEffect(() => {
    if (atual && !f) setF(formularioDe(atual));
  }, [atual, f]);

  const aplicar = (c: ConfiguracaoPedidosResumo) => {
    cliente.setQueryData(chave, c);
    setF(formularioDe(c));
  };
  const salvar = useMutation({
    mutationFn: (corpo: SalvarConfiguracaoPedidos) => api<ConfiguracaoPedidosResumo>('/pedidos/configuracao', { metodo: 'PUT', corpo }),
    onSuccess: (c) => {
      aplicar(c);
      setMensagem(c.erro ? 'Configuração salva, mas a leitura dos produtos falhou: veja o motivo no quadro Situação.' : 'Configuração salva.');
    },
  });
  const novoLink = useMutation({ mutationFn: () => api<ConfiguracaoPedidosResumo>('/pedidos/configuracao/novo-link', { metodo: 'POST' }), onSuccess: (c) => cliente.setQueryData(chave, c) });
  const atualizar = useMutation({ mutationFn: () => api<ConfiguracaoPedidosResumo>('/pedidos/configuracao/atualizar', { metodo: 'POST' }), onSuccess: (c) => cliente.setQueryData(chave, c) });
  const previa = useMutation({ mutationFn: (x: { fonte: FontePedidos; consultaId: string; colunas: ColunasCatalogo & { dadosDoCatalogo: boolean } }) => api<PreviaCatalogo>('/pedidos/configuracao/previa', { metodo: 'POST', corpo: x }) });

  const consulta = consultas.find((c) => c.id === f?.consultaId);
  const doFarmaerp = f?.fonte === 'FARMAERP';
  const colunasDaConsulta = useMemo(
    () => (doFarmaerp ? COLUNAS_PRODUTO_FARMAERP : previa.data?.colunas.length ? previa.data.colunas : (consulta?.colunas ?? [])),
    [doFarmaerp, previa.data, consulta],
  );

  if (error) return <Alerta>{(error as Error).message}</Alerta>;
  if (!atual || !f) return <p className="text-sm text-slate-500">Carregando…</p>;

  const mudar = (parte: Partial<Formulario>) => {
    setMensagem(null);
    setF({ ...f, ...parte });
  };
  const corpo = corpoDe(f);
  const problema = !doFarmaerp && !f.consultaId
    ? 'Escolha a consulta dos produtos.'
    : f.localRetirada.trim() && !pontoDoTexto(f.localRetirada)
      ? 'Não entendi as coordenadas do local de retirada. Cole como "-23.5505, -46.6333".'
      : (problemaNaConfigPedidos(corpo.config) ?? problemaNosPrazosPedidos(corpo.intervaloMinutos, corpo.validadeMinutos) ?? problemaNoHorario(f.horario));
  const semHorario = f.horario.every((d) => d.length === 0);
  const link = atual.codigoLink ? `${window.location.origin}${caminhoCatalogo(atual.codigoLink)}` : null;

  const escolherConsulta = (id: string) => {
    const c = consultas.find((x) => x.id === id);
    previa.reset();
    // As colunas conhecidas vêm sugeridas; o que já foi escolhido e existe na consulta nova fica.
    const sugeridas = colunasSugeridasPedidos(c?.colunas ?? []);
    const colunas = Object.fromEntries(Object.entries(f.colunas).map(([k, v]) => [k, v && c?.colunas.includes(v) ? v : sugeridas[k as keyof ColunasCatalogo]])) as unknown as ColunasCatalogo;
    mudar({ consultaId: id, colunas });
  };
  const escolherFonte = (fonte: FontePedidos) => {
    previa.reset();
    const c = consultas.find((x) => x.id === f.consultaId);
    // O detalhe só fica com o que a fonte nova também traz.
    const traz = fonte === 'FARMAERP' ? COLUNAS_PRODUTO_FARMAERP : (c?.colunas ?? []);
    mudar({
      fonte,
      colunas: fonte === 'FARMAERP' ? COLUNAS_CATALOGO_FARMAERP : formularioDe({ ...atual, fonte: 'CONSULTA' }).colunas,
      camposDetalhe: f.camposDetalhe.filter((d) => traz.includes(d.coluna)),
    });
  };
  const mostraFonte = atual.farmaerpDisponivel || f.fonte === 'FARMAERP';

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
      <form
        className="space-y-6"
        onSubmit={(e) => {
          e.preventDefault();
          if (!problema) salvar.mutate(corpo);
        }}
      >
        <Secao titulo="Catálogo">
          <label className="flex items-start gap-2 text-sm text-slate-700">
            <input type="checkbox" className="mt-0.5" checked={f.ativo} onChange={(e) => mudar({ ativo: e.target.checked })} />
            <span>
              <span className="font-medium text-slate-900">Receber pedidos pelo link</span>
              <span className="mt-0.5 block text-xs text-slate-500">Desligado, quem abrir o link vê “catálogo indisponível”.</span>
            </span>
          </label>
          <LogoDaLoja atual={atual} aoMudar={(c) => cliente.setQueryData(chave, c)} />
          <Campo
            rotulo="WhatsApp da loja (opcional)"
            inputMode="tel"
            value={f.whatsappLoja}
            placeholder="(11) 98765-4321"
            onChange={(e) => mudar({ whatsappLoja: e.target.value })}
            ajuda="Aparece no acompanhamento do pedido como “Falar com a loja no WhatsApp”, com o número do pedido, os produtos e o total já escritos."
          />
          <Campo rotulo="Mensagem de boas-vindas" value={f.mensagem} maxLength={LIMITES_PEDIDOS.mensagem} placeholder="Pedidos até as 17h saem no mesmo dia" onChange={(e) => mudar({ mensagem: e.target.value })} />
        </Secao>

        <Secao titulo="Produtos">
          {mostraFonte && (
            <Selecao rotulo="Fonte dos produtos" value={f.fonte} onChange={(e) => escolherFonte(e.target.value as FontePedidos)}>
              <option value="CONSULTA">Consulta SQL (banco do sistema, pelo agente)</option>
              <option value="FARMAERP" disabled={!atual.farmaerpDisponivel}>FarmaERP (API){atual.farmaerpDisponivel ? '' : ' — complete a integração'}</option>
            </Selecao>
          )}
          {!mostraFonte && consultas.length === 0 && (
            <Alerta tipo="info">
              Nenhuma consulta SQL cadastrada. Se a empresa usa o FarmaERP, complete a integração em{' '}
              <Link to="/entregas?aba=integracao" className="font-medium underline">Entregas › Integração</Link> (chave, filial e endereço) e escolha aqui os produtos do FarmaERP.
            </Alerta>
          )}
          {doFarmaerp ? (
            <div className="space-y-1 rounded-md border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700" data-testid="fonte-farmaerp">
              <p>Os produtos vêm da API do FarmaERP desta filial, a cada atualização: código, código de barras, nome, preço, preço anterior, unidade, categoria e estoque. Não há colunas para escolher.</p>
              {!atual.farmaerpDisponivel && <p className="text-amber-700">A integração do FarmaERP está incompleta: confira a chave, a filial e o endereço em Entregas › Integração.</p>}
            </div>
          ) : (
          <>
          <Selecao rotulo="Consulta" value={f.consultaId} onChange={(e) => escolherConsulta(e.target.value)}>
            <option value="">Escolher…</option>
            {consultas.map((c) => (
              <option key={c.id} value={c.id} disabled={c.pedeParametro}>{c.nome}{c.pedeParametro ? ' (pede valores digitados)' : ''}</option>
            ))}
          </Selecao>
          {f.consultaId && colunasDaConsulta.length === 0 && <p className="text-xs text-amber-700">As colunas desta consulta ainda não foram lidas. Clique em “Ler a consulta agora”.</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            {COLUNAS.map(({ chave: k, rotulo, obrigatoria, ajuda }) => (
              <div key={k}>
                <Selecao rotulo={obrigatoria ? rotulo : `${rotulo} (opcional)`} value={f.colunas[k] ?? ''} onChange={(e) => mudar({ colunas: { ...f.colunas, [k]: e.target.value || (obrigatoria ? '' : null) } })}>
                  <option value="">{obrigatoria ? 'Escolher…' : 'Nenhuma'}</option>
                  {[...new Set([...(f.colunas[k] ? [f.colunas[k] as string] : []), ...colunasDaConsulta])].map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </Selecao>
                {ajuda && <p className="mt-1 text-xs text-slate-500">{ajuda}</p>}
              </div>
            ))}
          </div>
          </>
          )}
          <label className="flex items-start gap-2 text-sm text-slate-700">
            <input type="checkbox" className="mt-0.5" checked={f.comFotos} onChange={(e) => mudar({ comFotos: e.target.checked })} />
            <span>
              <span className="font-medium text-slate-900">Mostrar a foto dos produtos</span>
              <span className="mt-0.5 block text-xs text-slate-500">As fotos vêm do catálogo, pelo código de barras, e são as mesmas das telas. Cada busca conta no consumo da empresa no catálogo.</span>
            </span>
          </label>
          <label className="flex items-start gap-2 text-sm text-slate-700">
            <input type="checkbox" className="mt-0.5" checked={f.dadosDoCatalogo} onChange={(e) => mudar({ dadosDoCatalogo: e.target.checked })} />
            <span>
              <span className="font-medium text-slate-900">Nome e categoria do catálogo</span>
              <span className="mt-0.5 block text-xs text-slate-500">
                O nome e a categoria vêm do catálogo, pelo código de barras, no lugar das colunas do sistema. Produto que o catálogo não tem com nome e categoria não aparece na loja. Preço e estoque continuam vindo do sistema. Produto novo entra depois de achado no catálogo (em alguns minutos), e cada busca conta no consumo.
              </span>
            </span>
          </label>
          <div>
            <Botao variante="secundario" disabled={(!doFarmaerp && !f.consultaId) || previa.isPending} onClick={() => previa.mutate({ fonte: f.fonte, consultaId: doFarmaerp ? '' : f.consultaId, colunas: { ...f.colunas, dadosDoCatalogo: f.dadosDoCatalogo } })}>
              {previa.isPending ? 'Lendo…' : doFarmaerp ? 'Ler os produtos agora' : 'Ler a consulta agora'}
            </Botao>
          </div>
          {previa.error && <Alerta>{(previa.error as Error).message}</Alerta>}
          {previa.data && <ResultadoPrevia previa={previa.data} />}
        </Secao>

        <Secao titulo="Detalhe do produto">
          <p className="text-xs text-slate-500">Quando o cliente toca num produto, abre um cartão com a foto grande e estes dados da consulta. Escolha só o que o cliente pode ver: custo e margem, por exemplo, ficam de fora. Até {MAX_CAMPOS_DETALHE} campos.</p>
          {colunasDaConsulta.length === 0 && <p className="text-xs text-amber-700">Leia a consulta para escolher os campos.</p>}
          <div className="grid gap-1.5 sm:grid-cols-2">
            {[...colunasDaConsulta, ...f.camposDetalhe.map((d) => d.coluna).filter((c) => !colunasDaConsulta.includes(c))].map((col) => {
              const escolhido = f.camposDetalhe.find((d) => d.coluna === col);
              // Escolhida antes, mas a consulta não traz mais: aparece para poder desmarcar.
              const sumiu = colunasDaConsulta.length > 0 && !colunasDaConsulta.includes(col);
              return (
                <div key={col} className="flex items-center gap-2 rounded-md border border-slate-200 px-2 py-1.5">
                  <input
                    type="checkbox"
                    aria-label={`Mostrar ${col} no detalhe`}
                    checked={!!escolhido}
                    disabled={!escolhido && f.camposDetalhe.length >= MAX_CAMPOS_DETALHE}
                    onChange={(e) => mudar({ camposDetalhe: e.target.checked ? [...f.camposDetalhe, { coluna: col, rotulo: rotuloSugerido(col) }] : f.camposDetalhe.filter((d) => d.coluna !== col) })}
                  />
                  <span className={`w-28 shrink-0 truncate font-mono text-xs ${sumiu ? 'text-red-700 line-through' : 'text-slate-600'}`} title={sumiu ? `A consulta não traz mais “${col}”: desmarque` : col}>{col}</span>
                  {sumiu && <span className="shrink-0 text-xs text-red-700">não vem mais na consulta</span>}
                  {escolhido && (
                    <input
                      aria-label={`Nome de ${col} para o cliente`}
                      className="min-w-0 flex-1 rounded border border-slate-300 px-2 py-1 text-sm"
                      maxLength={40}
                      value={escolhido.rotulo}
                      onChange={(e) => mudar({ camposDetalhe: f.camposDetalhe.map((d) => (d.coluna === col ? { ...d, rotulo: e.target.value } : d)) })}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </Secao>

        <Secao titulo="Entrega e pedido mínimo">
          <div className="space-y-2 rounded-md border border-slate-200 p-2.5" data-testid="taxa-por-distancia">
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5" checked={f.porDistancia} onChange={(e) => mudar({ porDistancia: e.target.checked })} />
              <span>
                <span className="font-medium text-slate-900">Cobrar a entrega pela distância</span>
                <span className="block text-xs text-slate-500">
                  A taxa sai da aba Taxas de entrega (tipo Entrega: faixas de km ou base + km, com os adicionais), da base de Entregas até o cliente, pela localização do celular ou pelo endereço no mapa. O valor de cada forma de entrega abaixo vira um acréscimo (ex.: Expressa + R$ 5,00).
                </span>
              </span>
            </label>
            {f.porDistancia && (
              <label className="flex flex-wrap items-center gap-1.5 text-sm text-slate-700">
                Quando não der para medir (sem base de Entregas ou endereço não achado no mapa): R$
                <input aria-label="Taxa quando não der para medir a distância" inputMode="decimal" className="w-24 rounded-md border border-slate-300 px-2 py-1.5 text-sm" value={f.semPonto} onChange={(e) => mudar({ semPonto: e.target.value })} />
              </label>
            )}
            {f.porDistancia && centavosDoCampo(f.semPonto) === 0 && <p className="text-xs text-amber-700">Com R$ 0,00 aqui, quem não for achado no mapa paga só o acréscimo da forma de entrega.</p>}
            {f.porDistancia && <p className="text-xs text-slate-500">Vendedores com o aplicativo antes da versão 1.4.0 não conseguem lançar venda com entrega enquanto esta opção estiver ligada.</p>}
          </div>
          <label className="flex items-start gap-2 rounded-md border border-slate-200 p-2.5 text-sm">
            <input type="checkbox" className="mt-0.5" data-testid="somente-localizacao" checked={f.somenteLocalizacao} onChange={(e) => mudar({ somenteLocalizacao: e.target.checked })} />
            <span>
              <span className="font-medium text-slate-900">Entregar só pela localização do celular</span>
              <span className="block text-xs text-slate-500">
                O cliente não escolhe nem digita endereço: toca em “Usar minha localização” e só confere o número e o complemento. Sem permitir a localização, ele não fecha a compra com entrega (retirar na loja continua valendo). Não vale para as vendas pelo aplicativo.
              </span>
            </span>
          </label>
          <div className="space-y-2">
            {MODALIDADES_ENTREGA.map((m) => (
              <div key={m} className="flex flex-wrap items-center gap-3 rounded-md border border-slate-200 p-2.5">
                <label className="flex min-w-[220px] flex-1 items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-0.5" checked={f.modalidades[m].ativa} onChange={(e) => mudar({ modalidades: { ...f.modalidades, [m]: { ...f.modalidades[m], ativa: e.target.checked } } })} />
                  <span>
                    <span className="font-medium text-slate-900">{ROTULO_MODALIDADE[m].titulo}</span>
                    <span className="block text-xs text-slate-500">{ROTULO_MODALIDADE[m].ajuda}</span>
                  </span>
                </label>
                {f.modalidades[m].ativa && (
                  <label className="flex items-center gap-1.5 text-sm text-slate-700">
                    {f.porDistancia && m !== 'RETIRADA' ? 'Acréscimo R$' : 'Taxa R$'}
                    <input aria-label={`Taxa de ${ROTULO_MODALIDADE[m].titulo}`} inputMode="decimal" className="w-24 rounded-md border border-slate-300 px-2 py-1.5 text-sm" value={f.modalidades[m].preco} onChange={(e) => mudar({ modalidades: { ...f.modalidades, [m]: { ...f.modalidades[m], preco: e.target.value } } })} />
                  </label>
                )}
              </div>
            ))}
          </div>
          {f.modalidades.AGENDADA.ativa && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Campo rotulo="Agendar até quantos dias à frente" type="number" min={1} max={30} value={f.agDias} onChange={(e) => mudar({ agDias: e.target.value })} />
              <Selecao rotulo="Tamanho de cada faixa de horário" value={f.agDuracao} onChange={(e) => mudar({ agDuracao: Number(e.target.value) })}>
                {DURACOES_FAIXA.map((d) => (
                  <option key={d} value={d}>{d < 60 ? `${d} minutos` : d === 60 ? '1 hora' : `${d / 60} horas`}</option>
                ))}
              </Selecao>
            </div>
          )}
          {f.modalidades.RETIRADA.ativa && (
            <>
              <Campo rotulo="Endereço para retirada" value={f.enderecoRetirada} maxLength={LIMITES_PEDIDOS.enderecoRetirada} placeholder="Rua das Flores, 100 – Centro" onChange={(e) => mudar({ enderecoRetirada: e.target.value })} />
              <Campo
                rotulo="Local exato da retirada no mapa (opcional)"
                value={f.localRetirada}
                placeholder="-23.5505, -46.6333"
                onChange={(e) => mudar({ localRetirada: e.target.value })}
                ajuda="O cliente vê o botão “Ver no mapa”. Sem as coordenadas, o mapa procura pelo endereço. Para pegar: no Google Maps, clique com o botão direito no lugar exato e clique nos números que aparecem (eles são copiados)."
              />
            </>
          )}
          <Campo rotulo="Pedido mínimo (R$, opcional)" inputMode="decimal" value={f.minimo} placeholder="Sem mínimo" onChange={(e) => mudar({ minimo: e.target.value })} ajuda="Conta só os produtos, sem a taxa de entrega." />
        </Secao>

        <Secao titulo="Horário de funcionamento">
          <p className="text-xs text-slate-500">Fora do horário, o catálogo fica só para olhar, e só a entrega agendada continua aceitando pedidos.</p>
          <EditorHorario horario={f.horario} aoMudar={(horario) => mudar({ horario })} />
          {semHorario && <p className="text-xs text-amber-700">Sem horário cadastrado, a loja aparece sempre fechada: só a entrega agendada recebe pedidos.</p>}
        </Secao>

        <Secao titulo="Separação e tempos">
          <p className="text-sm text-slate-600">O Flow mede sozinho quanto tempo cada pedido fica em cada fase. Com um limite, o tempo fica amarelo perto dele e vermelho quando passa. Vazio não tem limite.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {FASES_PEDIDO.map((x) => (
              <Campo key={x} rotulo={`${ROTULO_FASE[x].titulo} (minutos)`} ajuda={ROTULO_FASE[x].ajuda} type="number" min={1} max={MAX_PRAZO_FASE} value={f.prazos[x]} onChange={(e) => mudar({ prazos: { ...f.prazos, [x]: e.target.value } })} />
            ))}
          </div>
          <p className="text-xs text-slate-500">O limite novo vale para as fases que começarem depois de salvar.</p>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5" checked={f.exigirConferencia} onChange={(e) => mudar({ exigirConferencia: e.target.checked })} />
            <span>
              <span className="font-medium text-slate-900">Só concluir com todos os produtos conferidos</span>
              <span className="block text-xs text-slate-500">O pedido só é aceito depois de conferir tudo na tela de separação do site. Com isto ligado, o aplicativo não aceita pedidos.</span>
            </span>
          </label>
        </Secao>

        <Secao titulo="Folha de lançamento">
          <Selecao rotulo="Impressora da folha" value={f.impressoraFolhaId} onChange={(e) => mudar({ impressoraFolhaId: e.target.value })}>
            <option value="">Nenhuma (só na tela)</option>
            {impressoras.map((i) => (
              <option key={i.id} value={i.id}>{i.nome}</option>
            ))}
          </Selecao>
          <p className="text-xs text-slate-500">Uma térmica de cupom (ESC/POS, 80 mm), cadastrada em Impressoras. A folha traz, em códigos de barras, o código de quem aceitou o pedido (o “Código no ERP”, em Usuários), o telefone do cliente e um código por unidade de cada produto.</p>
          {impressoras.length === 0 && <p className="text-xs text-amber-700">Nenhuma impressora ESC/POS cadastrada.</p>}
        </Secao>

        <Secao titulo="Vendas no app">
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5" checked={f.vendas.ativo} onChange={(e) => mudar({ vendas: { ...f.vendas, ativo: e.target.checked } })} />
            <span>
              <span className="font-medium text-slate-900">Vendedores lançam pedidos pelo aplicativo</span>
              <span className="block text-xs text-slate-500">Quem tem a permissão “Lançar vendas pelo aplicativo” vê “Nova venda” na guia Pedidos do celular. Usa os mesmos produtos, preços, estoque, entregas e taxas daqui. O pedido já nasce aceito pelo vendedor (Em separação), e a folha de lançamento sai com o código dele no ERP.</span>
            </span>
          </label>
          {f.vendas.ativo && (
            <div className="space-y-3 pl-6">
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-0.5" checked={f.vendas.foraDoHorario} onChange={(e) => mudar({ vendas: { ...f.vendas, foraDoHorario: e.target.checked } })} />
                <span>
                  <span className="font-medium text-slate-900">Vender com a loja fechada</span>
                  <span className="block text-xs text-slate-500">Todas as formas de entrega ligadas ficam disponíveis para o vendedor fora do horário de funcionamento.</span>
                </span>
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-0.5" checked={f.vendas.exigirMinimo} onChange={(e) => mudar({ vendas: { ...f.vendas, exigirMinimo: e.target.checked } })} />
                <span>
                  <span className="font-medium text-slate-900">Exigir o pedido mínimo</span>
                  <span className="block text-xs text-slate-500">Desmarcado, o vendedor vende abaixo do mínimo do link.</span>
                </span>
              </label>
              <Campo
                rotulo="Desconto máximo do vendedor (% dos produtos)"
                type="number"
                min={0}
                max={MAX_DESCONTO_VENDEDOR_PERCENTUAL}
                value={f.descontoVendedor}
                onChange={(e) => mudar({ descontoVendedor: e.target.value })}
                ajuda={`0 = sem desconto. Até ${MAX_DESCONTO_VENDEDOR_PERCENTUAL}%. O desconto aparece no pedido, no acompanhamento do cliente e na folha.`}
              />
            </div>
          )}
        </Secao>

        <Secao titulo="Atualização dos produtos">
          <div className="grid gap-3 sm:grid-cols-2">
            <Campo rotulo="Atualizar a cada (minutos)" type="number" min={LIMITES_PEDIDOS.intervaloMinutos[0]} max={LIMITES_PEDIDOS.intervaloMinutos[1]} value={f.intervalo} onChange={(e) => mudar({ intervalo: e.target.value })} ajuda="Cada atualização consulta o banco do sistema." />
            <Campo rotulo="Validade (minutos)" type="number" min={LIMITES_PEDIDOS.validadeMinutos[0]} max={LIMITES_PEDIDOS.validadeMinutos[1]} value={f.validade} onChange={(e) => mudar({ validade: e.target.value })} ajuda="Passou disso sem atualizar, o catálogo sai do ar para não mostrar preço velho." />
          </div>
        </Secao>

        {problema && <p className="text-sm text-amber-700">{problema}</p>}
        {salvar.error && <Alerta>{(salvar.error as Error).message}</Alerta>}
        {mensagem && <Alerta tipo={atual.erro ? 'aviso' : 'info'}>{mensagem}</Alerta>}
        <div className="flex justify-end gap-2">
          <Botao variante="secundario" onClick={() => setF(formularioDe(atual))} disabled={salvar.isPending}>Desfazer mudanças</Botao>
          <Botao type="submit" disabled={!!problema || salvar.isPending}>{salvar.isPending ? 'Salvando…' : 'Salvar'}</Botao>
        </div>
      </form>

      <aside className="space-y-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <h3 className="mb-2 text-sm font-semibold text-slate-900">Situação</h3>
          <Selo cor={COR_SITUACAO[atual.situacao]}>{ROTULO_SITUACAO_CATALOGO[atual.situacao]}</Selo>
          <dl className="mt-3 space-y-1 text-sm text-slate-600">
            <div>{atual.quantidadeItens} produtos no catálogo</div>
            <div>Atualizado: {atual.dadosEm ? formatarData(atual.dadosEm) : 'nunca'}</div>
            {atual.fonte === 'FARMAERP' ? <div>Produtos: FarmaERP (API)</div> : atual.consultaNome && <div>Consulta: {atual.consultaNome}</div>}
            {atual.responsavelNome && <div>Roda em nome de: {atual.responsavelNome}</div>}
          </dl>
          {atual.catalogoSemChave && (f.comFotos || f.dadosDoCatalogo) && (
            <div className="mt-3">
              <Alerta tipo="aviso">A empresa não tem a chave do catálogo: fotos, nome e categoria não são buscados. Cadastre a chave em Posts, Marca da empresa.</Alerta>
            </div>
          )}
          {atual.erro && <div className="mt-3"><Alerta tipo="aviso">Última atualização falhou: {atual.erro}</Alerta></div>}
          {atual.ativo && (
            <Botao variante="secundario" className="mt-3" disabled={atualizar.isPending} onClick={() => atualizar.mutate()}>
              {atualizar.isPending ? 'Atualizando…' : 'Atualizar agora'}
            </Botao>
          )}
          {atual.ativo && (f.comFotos || f.dadosDoCatalogo) && (
            <p className="mt-2 text-xs text-slate-500" data-testid="aviso-fotos">
              {atualizar.isSuccess
                ? `Relendo o catálogo (fotos${f.dadosDoCatalogo ? ', nome e categoria' : ''}): o que mudou aparece na loja em alguns minutos.`
                : `O que mudar no catálogo (${f.dadosDoCatalogo ? 'foto, nome, categoria' : 'foto'}) aparece sozinho em até um dia. “Atualizar agora” relê todos na hora; cada produto conta no consumo do catálogo.`}
            </p>
          )}
          {atualizar.error && <div className="mt-2"><Alerta>{(atualizar.error as Error).message}</Alerta></div>}
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <h3 className="mb-2 text-sm font-semibold text-slate-900">Link para os clientes</h3>
          {link ? (
            <>
              <a href={link} target="_blank" rel="noreferrer" className="block break-all rounded bg-slate-100 px-2 py-1.5 font-mono text-xs text-blue-700 hover:underline" data-testid="link-catalogo">{link}</a>
              <p className="mt-2 text-xs text-slate-500">O mesmo link para todos: mande no WhatsApp, no status ou na bio do Instagram.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Botao variante="secundario" onClick={() => void navigator.clipboard?.writeText(link)}>Copiar</Botao>
                <Botao
                  variante="secundario"
                  disabled={novoLink.isPending}
                  onClick={() => window.confirm('Gerar um link novo? O link atual para de funcionar na hora, inclusive onde você já divulgou.') && novoLink.mutate()}
                >
                  Gerar link novo
                </Botao>
              </div>
            </>
          ) : (
            <p className="text-sm text-slate-500">O link é criado quando você salva a configuração pela primeira vez.</p>
          )}
        </div>
      </aside>
    </div>
  );
}

function Secao({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <fieldset className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
      <legend className="px-1 text-sm font-semibold text-slate-900">{titulo}</legend>
      {children}
    </fieldset>
  );
}

const ROTULO_VINCULO: Record<VinculoCatalogo, { texto: string; cor: string }> = {
  VINCULADO: { texto: 'Vinculado', cor: 'text-green-700' },
  NAO_ACHADO: { texto: 'Não achado', cor: 'text-amber-700' },
  NAO_PROCURADO: { texto: 'Ainda não procurado', cor: 'text-slate-500' },
  SEM_CODIGO: { texto: 'Sem código de barras válido', cor: 'text-red-700' },
};

function ResultadoPrevia({ previa }: { previa: PreviaCatalogo }) {
  const fora = [
    previa.descartados && `${previa.descartados} sem código, nome ou preço`,
    previa.semEstoque && `${previa.semEstoque} sem estoque`,
    previa.repetidos && `${previa.repetidos} com código repetido`,
    previa.banidos && `${previa.banidos} banidos`,
    previa.semCatalogo && `${previa.semCatalogo} sem nome e categoria no catálogo (os ainda não procurados entram quando forem achados)`,
    previa.cortados && `${previa.cortados} além do limite`,
  ].filter(Boolean);
  return (
    <div className="rounded-md border border-slate-200">
      <p className="border-b border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
        <strong>{previa.total}</strong> produtos entram no catálogo{fora.length ? `; ficaram de fora: ${fora.join(', ')}` : ''}.
      </p>
      <p className="border-b border-slate-200 px-3 py-2 text-xs text-slate-600" data-testid="vinculos-catalogo">
        Catálogo, pelo código de barras: {VINCULOS_CATALOGO.map((v) => `${previa.vinculos[v]} ${ROTULO_VINCULO[v].texto.toLowerCase()}`).join(', ')}.
      </p>
      {previa.itens.length > 0 && (
        <div className="max-h-72 overflow-auto">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-white text-slate-500">
              <tr>
                <th className="px-3 py-1.5 font-medium">Código</th>
                <th className="px-3 py-1.5 font-medium">Código de barras</th>
                <th className="px-3 py-1.5 font-medium">Produto</th>
                <th className="px-3 py-1.5 font-medium">Categoria</th>
                <th className="px-3 py-1.5 font-medium">Catálogo</th>
                <th className="px-3 py-1.5 text-right font-medium">Estoque</th>
                <th className="px-3 py-1.5 text-right font-medium">Preço</th>
              </tr>
            </thead>
            <tbody>
              {previa.itens.map((i) => (
                <tr key={i.codigo} className="border-t border-slate-100">
                  <td className="px-3 py-1.5 font-mono">{i.codigo}</td>
                  <td className="px-3 py-1.5 font-mono whitespace-nowrap">{i.codigoBarras ?? ''}</td>
                  <td className="px-3 py-1.5">{i.nome}{i.unidade ? ` (${i.unidade})` : ''}</td>
                  <td className="px-3 py-1.5">{i.categoria ?? ''}</td>
                  <td className={`px-3 py-1.5 ${ROTULO_VINCULO[i.vinculo].cor}`}>{ROTULO_VINCULO[i.vinculo].texto}</td>
                  <td className="px-3 py-1.5 text-right">{i.estoque ?? ''}</td>
                  <td className="whitespace-nowrap px-3 py-1.5 text-right">
                    {i.precoDeCentavos && <span className="mr-1 text-slate-400 line-through">{formatarCentavos(i.precoDeCentavos)}</span>}
                    {formatarCentavos(i.precoCentavos)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function EditorHorario({ horario, aoMudar }: { horario: HorarioFuncionamento; aoMudar: (h: HorarioFuncionamento) => void }) {
  const mudarDia = (d: number, periodos: HorarioFuncionamento[number]) => aoMudar(horario.map((x, i) => (i === d ? periodos : x)));
  // Seg a sex costumam ser iguais: copiar evita digitar cinco vezes.
  const copiarParaDiasUteis = (d: number) => aoMudar(horario.map((x, i) => (i >= 1 && i <= 5 ? horario[d].map((p) => ({ ...p })) : x)));
  return (
    <div className="divide-y divide-slate-100 rounded-md border border-slate-200">
      {DIAS_SEMANA.map((nome, d) => (
        <div key={nome} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
          <span className="w-20 font-medium text-slate-700">{nome}</span>
          {horario[d].length === 0 && <span className="text-slate-400">Fechado</span>}
          {horario[d].map((p, n) => (
            <span key={n} className="flex items-center gap-1">
              <input type="time" aria-label={`${nome}, período ${n + 1}, início`} className="rounded-md border border-slate-300 px-1.5 py-1" value={p.inicio} onChange={(e) => mudarDia(d, horario[d].map((x, i) => (i === n ? { ...x, inicio: e.target.value } : x)))} />
              até
              <input type="time" aria-label={`${nome}, período ${n + 1}, fim`} className="rounded-md border border-slate-300 px-1.5 py-1" value={p.fim} onChange={(e) => mudarDia(d, horario[d].map((x, i) => (i === n ? { ...x, fim: e.target.value } : x)))} />
              <button type="button" aria-label={`Tirar o período ${n + 1} de ${nome}`} className="px-1 text-slate-400 hover:text-red-600" onClick={() => mudarDia(d, horario[d].filter((_, i) => i !== n))}>✕</button>
            </span>
          ))}
          <span className="ml-auto flex gap-2">
            {horario[d].length < MAX_PERIODOS_POR_DIA && (
              <button type="button" className="text-xs text-blue-700 hover:underline" onClick={() => mudarDia(d, [...horario[d], horario[d].length ? { inicio: '14:00', fim: '18:00' } : { inicio: '08:00', fim: '18:00' }])}>
                {horario[d].length ? '+ período' : 'Abrir neste dia'}
              </button>
            )}
            {d >= 1 && d <= 5 && horario[d].length > 0 && (
              <button type="button" className="text-xs text-blue-700 hover:underline" onClick={() => copiarParaDiasUteis(d)}>Copiar para seg a sex</button>
            )}
          </span>
        </div>
      ))}
    </div>
  );
}

/** Até 600 px no maior lado, em PNG (mantém o fundo transparente): a logomarca fica leve no celular do cliente. */
async function reduzirLogo(arquivo: File): Promise<string> {
  const url = URL.createObjectURL(arquivo);
  try {
    const img = await new Promise<HTMLImageElement>((ok, erro) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => erro(new Error('Não deu para abrir a imagem. Use PNG, JPEG, WebP ou GIF.'));
      i.src = url;
    });
    const escala = Math.min(1, 600 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * escala));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * escala));
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}

function LogoDaLoja({ atual, aoMudar }: { atual: ConfiguracaoPedidosResumo; aoMudar: (c: ConfiguracaoPedidosResumo) => void }) {
  const enviar = useMutation({ mutationFn: async (arquivo: File) => api<ConfiguracaoPedidosResumo>('/pedidos/configuracao/logo', { metodo: 'PUT', corpo: { dados: await reduzirLogo(arquivo) } }), onSuccess: aoMudar });
  const apagar = useMutation({ mutationFn: () => api<ConfiguracaoPedidosResumo>('/pedidos/configuracao/logo', { metodo: 'DELETE' }), onSuccess: aoMudar });
  const erro = (enviar.error ?? apagar.error) as Error | null;
  return (
    <div>
      <span className="mb-1 block text-sm font-medium text-slate-700">Logomarca</span>
      <div className="flex flex-wrap items-center gap-3">
        {atual.logo ? <img src={atual.logo} alt="Logomarca atual" className="h-14 w-14 rounded-md border border-slate-200 object-contain" /> : <span className="flex h-14 w-14 items-center justify-center rounded-md border border-dashed border-slate-300 text-xs text-slate-400">sem</span>}
        <label className={`inline-flex cursor-pointer items-center rounded-md px-3 py-2 text-sm font-medium ring-1 ring-slate-300 hover:bg-slate-50 ${!atual.codigoLink ? 'pointer-events-none opacity-50' : ''}`}>
          {enviar.isPending ? 'Enviando…' : atual.logo ? 'Trocar' : 'Enviar logomarca'}
          <input
            type="file"
            aria-label="Arquivo da logomarca"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="sr-only"
            disabled={!atual.codigoLink || enviar.isPending}
            onChange={(e) => {
              const arquivo = e.target.files?.[0];
              e.target.value = '';
              if (arquivo) enviar.mutate(arquivo);
            }}
          />
        </label>
        {atual.logo && <Botao variante="secundario" disabled={apagar.isPending} onClick={() => apagar.mutate()}>Tirar</Botao>}
      </div>
      <p className="mt-1 text-xs text-slate-500">{atual.codigoLink ? 'Aparece no alto do catálogo e do acompanhamento do pedido. De preferência quadrada, com fundo transparente.' : 'Salve a configuração uma vez para enviar a logomarca.'}</p>
      {erro && <Alerta>{erro.message}</Alerta>}
    </div>
  );
}
