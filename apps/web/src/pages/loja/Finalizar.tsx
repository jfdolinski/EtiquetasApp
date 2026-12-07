import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { carregarTela } from '../../carregar';
import {
  centavosDe,
  chaveDoEnderecoDoCliente,
  chaveDoLocal,
  cpfDoCliente,
  documentoDoTomador,
  enderecoEmTexto,
  FORMAS_PAGAMENTO,
  formatarCentavos,
  LIMITES_DADOS_PEDIDO,
  MENSAGEM_SO_LOCALIZACAO,
  normalizarCelular,
  normalizarCep,
  PRECISAO_BOA_METROS,
  problemaNaLocalizacaoExigida,
  problemaNoEndereco,
  ROTULO_MODALIDADE,
  ROTULO_PAGAMENTO,
  textoDaMudanca,
  textoDataAgendamento,
  textoFaixa,
  trocoPara,
  UFS,
  unidadesDe,
  type CatalogoPublico,
  type ConferenciaDoEndereco,
  type CotacaoEntrega,
  type EnderecoPedido,
  type FaixaAgendamento,
  type FormaPagamento,
  type ItemCatalogo,
  type LocalizacaoPedido,
  type ModalidadeEntrega,
  type MudancaCarrinho,
  type NovoPedido,
  type PedidoCriado,
} from '@etiquetas/shared';
import { Bloco, BotaoMapa, ErroLoja, Linha, Rotulo, Voltar, gravar, ler, pedir } from './comum';

const MapaPino = carregarTela(() => import('./MapaPino'));

interface DadosCliente {
  nome: string;
  telefone: string;
  endereco: EnderecoPedido;
}

const ENDERECO_VAZIO: EnderecoPedido = { cep: '', rua: '', numero: '', semNumero: false, complemento: '', bairro: '', cidade: '', uf: '' };
const CHAVE_CLIENTE = 'etiquetas.loja.cliente';
const campo = 'w-full rounded-md border border-slate-300 bg-white px-3 py-2.5 text-base focus:border-blue-500 focus:outline-none';
const botaoPrincipal = 'w-full rounded-full bg-blue-600 py-3 text-base font-semibold text-white disabled:bg-slate-300';

/** 000.000.000-00 enquanto digita; com mais de 11 dígitos, fica só o número (CNPJ). */
function mascaraDocumento(v: string, soCpf: boolean): string {
  const d = v.replace(/\D/g, '').slice(0, soCpf ? 11 : 14);
  if (d.length > 11) return d;
  return [d.slice(0, 3), d.slice(3, 6), d.slice(6, 9)].filter(Boolean).join('.') + (d.length > 9 ? `-${d.slice(9)}` : '');
}
const mascaraCelular = (v: string) => {
  const d = v.replace(/\D/g, '').slice(0, 11);
  if (d.length <= 2) return d;
  if (d.length <= 7) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
};
const mascaraCep = (v: string) => {
  const d = v.replace(/\D/g, '').slice(0, 8);
  return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
};
/** A rua que o celular achou: mudar só o número não muda o ponto. */
const chaveDaRua = (e: EnderecoPedido) => chaveDoLocal({ ...e, numero: '', semNumero: true });

type Passo = 'cliente' | 'endereco' | 'formulario' | 'pino' | 'entrega' | 'pagamento';
const ETAPAS = ['Você', 'Endereço', 'Entrega', 'Pagamento'];
const NUMERO_DA_ETAPA: Record<Passo, number> = { cliente: 0, endereco: 1, formulario: 1, pino: 1, entrega: 2, pagamento: 3 };

/** Fechar a compra em etapas: quem é, onde entregar, como entregar e como pagar. */
export function Finalizar({
  codigo,
  catalogo,
  linhas,
  subtotal,
  aoVoltar,
  aoMudanca,
  aoEnviar,
}: {
  codigo: string;
  catalogo: CatalogoPublico;
  linhas: { item: ItemCatalogo; quantidade: number; observacao?: string }[];
  subtotal: number;
  aoVoltar: () => void;
  aoMudanca: (itens: { codigo: string; quantidade: number }[]) => Promise<void>;
  aoEnviar: (p: PedidoCriado) => void;
}) {
  // Quem já pediu aqui não digita tudo de novo: os dados ficam só neste aparelho (o ponto no mapa, nunca).
  const [guardado] = useState(() => ler<DadosCliente>(CHAVE_CLIENTE, { nome: '', telefone: '', endereco: ENDERECO_VAZIO }));
  const temRetirada = catalogo.modalidades.some((m) => m.modalidade === 'RETIRADA');
  const temEntrega = catalogo.modalidades.some((m) => m.modalidade !== 'RETIRADA');
  /** A loja entrega só pela localização do celular: sem endereços guardados nem digitados. */
  const soLocalizacao = !!catalogo.somenteLocalizacao;
  const [passo, setPasso] = useState<Passo>('cliente');
  const [nome, setNome] = useState(guardado.nome);
  const [telefone, setTelefone] = useState(guardado.telefone);
  // CPF (ou CNPJ, sem o FarmaERP): não fica guardado no aparelho.
  const [documento, setDocumento] = useState('');
  const documentoValido = (catalogo.pedeCpf ? cpfDoCliente(documento) : documentoDoTomador(documento)) ?? null;

  const [achados, setAchados] = useState<{ documento: string; enderecos: EnderecoPedido[] } | null>(null);
  const [endereco, setEndereco] = useState<EnderecoPedido>(ENDERECO_VAZIO);
  const [localizacao, setLocalizacao] = useState<LocalizacaoPedido | null>(null);
  /** O formulário veio do celular: o ponto já existe. */
  const [doCelular, setDoCelular] = useState<{ ponto: LocalizacaoPedido; local: string } | null>(null);
  const [pino, setPino] = useState<{ ponto: { lat: number; lon: number } | null; origem: 'ENDERECO' | 'LOJA' | 'CELULAR' | null }>({ ponto: null, origem: null });
  const [retirar, setRetirar] = useState(!temEntrega);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [avisoEndereco, setAvisoEndereco] = useState<string | null>(null);
  const [cepSituacao, setCepSituacao] = useState<string | null>(null);
  /** O que o celular achou: com a entrega só pela localização, rua, cidade e estado achados ficam fixos. */
  const [achado, setAchado] = useState<EnderecoPedido | null>(null);
  const fixo = (c: 'rua' | 'cidade' | 'uf') => soLocalizacao && !!doCelular && !!achado?.[c]?.trim();

  const [modalidade, setModalidade] = useState<ModalidadeEntrega | null>(null);
  const [faixa, setFaixa] = useState<FaixaAgendamento | null>(null);
  const [cotacao, setCotacao] = useState<{ chave: string; valor: CotacaoEntrega } | null>(null);
  const [falhouCotacao, setFalhouCotacao] = useState<string | null>(null);
  const [tentativa, setTentativa] = useState(0);

  const [pagamento, setPagamento] = useState<FormaPagamento>('PIX');
  const [trocoTexto, setTrocoTexto] = useState('');
  const [semTroco, setSemTroco] = useState(false);
  const [observacao, setObservacao] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [mudancas, setMudancas] = useState<MudancaCarrinho[]>([]);

  const ir = (p: Passo) => {
    setErro(null);
    setPasso(p);
    window.scrollTo(0, 0);
  };
  // Resposta que chega depois de o cliente ter voltado ou escolhido outra coisa não vale mais.
  const vez = useRef(0);
  const cancelar = () => {
    vez.current += 1;
    setOcupado(null);
  };

  // 1. Você -------------------------------------------------------------------------------------
  const problemaDocumento = catalogo.pedeCpf
    ? documentoValido ? null : documento.trim() ? 'CPF inválido. Confira os números.' : 'Informe o seu CPF.'
    : documento.trim() && !documentoValido ? 'CPF ou CNPJ inválido. Confira os números.' : null;
  const problemaDados = problemaDocumento ?? (nome.trim().length < 2 ? 'Informe o seu nome.' : !normalizarCelular(telefone) ? 'Informe um celular com DDD.' : null);

  useEffect(() => {
    if (soLocalizacao || !documentoValido || achados?.documento === documentoValido) return;
    let valendo = true;
    pedir<{ enderecos: EnderecoPedido[] }>(`${codigo}/cliente/enderecos`, { cpf: documentoValido })
      .then((r) => valendo && setAchados({ documento: documentoValido, enderecos: r.enderecos }))
      .catch(() => valendo && setAchados({ documento: documentoValido, enderecos: [] }));
    return () => {
      valendo = false;
    };
  }, [codigo, documentoValido, achados?.documento]);
  const procurando = !soLocalizacao && !!documentoValido && achados?.documento !== documentoValido;
  const enderecos = useMemo(() => {
    if (soLocalizacao) return [];
    const doCliente = documentoValido && achados?.documento === documentoValido ? achados.enderecos : [];
    const local = guardado.endereco && !problemaNoEndereco(guardado.endereco) ? [{ ...guardado.endereco, localizacao: undefined }] : [];
    const vistos = new Set(doCliente.map(chaveDoEnderecoDoCliente));
    return [...doCliente, ...local.filter((e) => !vistos.has(chaveDoEnderecoDoCliente(e)))];
  }, [achados, documentoValido, guardado, soLocalizacao]);

  // 2. Endereço ---------------------------------------------------------------------------------
  /** Com o endereço completo: segue, ou abre o mapa para confirmar o pino. */
  const conferir = async (e: EnderecoPedido) => {
    const minha = (vez.current += 1);
    setOcupado('Conferindo o endereço…');
    setAvisoEndereco(null);
    setLocalizacao(null);
    try {
      const r = await pedir<ConferenciaDoEndereco>(`${codigo}/cliente/endereco`, { endereco: e, documento: documentoValido });
      if (minha !== vez.current) return;
      if (r.confirmado) ir('entrega');
      else {
        setPino({ ponto: r.ponto, origem: r.origem });
        ir('pino');
      }
    } catch (x) {
      if (minha === vez.current) setAvisoEndereco((x as ErroLoja).message);
    } finally {
      if (minha === vez.current) setOcupado(null);
    }
  };
  const abrirFormulario = (e: EnderecoPedido, aviso: string | null) => {
    setEndereco(e);
    setCepSituacao(null);
    setAvisoEndereco(aviso);
    ir('formulario');
  };
  const entregar = () => {
    setRetirar(false);
    if (modalidade === 'RETIRADA') setModalidade(null);
  };
  const escolher = (e: EnderecoPedido) => {
    const pronto = { ...e, cep: mascaraCep(e.cep) };
    setDoCelular(null);
    entregar();
    if (problemaNoEndereco(pronto)) return abrirFormulario(pronto, 'Falta um pedaço deste endereço. Complete para seguir.');
    setEndereco(pronto);
    void conferir(pronto);
  };
  const usarLocalizacao = () => {
    setAvisoEndereco(null);
    if (!('geolocation' in navigator) || !window.isSecureContext)
      return setAvisoEndereco(soLocalizacao ? `Este navegador não informa a localização, e a loja entrega só por ela. Abra o link no navegador do celular${temRetirada ? ' ou escolha retirar na loja' : ''}.` : 'Este navegador não informa a localização. Escolha um endereço ou cadastre um novo.');
    const minha = (vez.current += 1);
    setOcupado('Procurando a sua localização…');
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        if (minha !== vez.current) return;
        const ponto: LocalizacaoPedido = { latitude: Math.round(pos.coords.latitude * 1e6) / 1e6, longitude: Math.round(pos.coords.longitude * 1e6) / 1e6, precisaoMetros: Math.round(pos.coords.accuracy) };
        setOcupado('Achando o seu endereço…');
        const r = await pedir<{ endereco: Partial<EnderecoPedido> | null }>(`${codigo}/local`, { latitude: ponto.latitude, longitude: ponto.longitude }).catch(() => ({ endereco: null }));
        if (minha !== vez.current) return;
        setOcupado(null);
        entregar();
        const e: EnderecoPedido = { ...ENDERECO_VAZIO, ...r.endereco, cep: mascaraCep(r.endereco?.cep ?? '') };
        setDoCelular({ ponto, local: e.rua ? chaveDaRua(e) : '' });
        setAchado(e);
        abrirFormulario(e, e.rua ? 'Achamos a sua localização. Confira o endereço e o número.' : 'Achamos a sua localização, mas não o nome da rua. Preencha o endereço.');
      },
      (x) => {
        if (minha !== vez.current) return;
        setOcupado(null);
        const saida = soLocalizacao ? (temRetirada ? ' A loja entrega só pela localização: sem ela, só dá para retirar na loja.' : ' A loja entrega só pela localização: sem ela, não dá para fechar a compra.') : ', ou escolha um endereço abaixo.';
        setAvisoEndereco(
          x.code === x.PERMISSION_DENIED
            ? `A localização está bloqueada para este site. Libere no cadeado ao lado do endereço da página e toque de novo${saida.startsWith(',') ? saida : `.${saida}`}`
            : `Não deu para achar a sua localização. Confira se o GPS está ligado e toque de novo${saida.startsWith(',') ? saida : `.${saida}`}`,
        );
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 },
    );
  };
  const seguirDoFormulario = () => {
    if (problemaNoEndereco(endereco)) return;
    if (!doCelular) return soLocalizacao ? setAvisoEndereco(MENSAGEM_SO_LOCALIZACAO) : void conferir(endereco);
    // Mudou a rua ou o GPS é impreciso: o cliente confirma o ponto no mapa.
    const mesmaRua = !doCelular.local || doCelular.local === chaveDaRua(endereco);
    if (mesmaRua && doCelular.ponto.precisaoMetros <= PRECISAO_BOA_METROS) {
      setLocalizacao(doCelular.ponto);
      return ir('entrega');
    }
    setPino({ ponto: { lat: doCelular.ponto.latitude, lon: doCelular.ponto.longitude }, origem: 'CELULAR' });
    ir('pino');
  };
  const buscarCep = async (cep: string) => {
    const n = normalizarCep(cep);
    if (!n) return;
    setCepSituacao('Buscando o endereço…');
    try {
      const d = await pedir<{ rua: string; bairro: string; cidade: string; uf: string }>(`${codigo}/cep/${n}`);
      setEndereco((e) => (normalizarCep(e.cep) === n ? { ...e, rua: d.rua || e.rua, bairro: d.bairro || e.bairro, cidade: d.cidade, uf: d.uf } : e));
      setCepSituacao(d.rua ? null : 'Este CEP vale para a cidade toda: preencha a rua e o bairro.');
    } catch (e) {
      setCepSituacao((e as Error).message);
    }
  };

  // 3. Entrega ----------------------------------------------------------------------------------
  const opcoes = catalogo.modalidades.filter((m) => !retirar || m.modalidade === 'RETIRADA');
  const escolhida: ModalidadeEntrega = opcoes.find((m) => m.modalidade === modalidade)?.modalidade ?? opcoes[0]?.modalidade ?? 'ENTREGA';
  const comEndereco = escolhida !== 'RETIRADA';
  const pelaDistancia = !!catalogo.taxaPorDistancia && !retirar;
  // Complemento, bairro e CEP não mexem no ponto; o horário da agendada pode ter adicional.
  const chaveCotacao = JSON.stringify([chaveDoLocal(endereco), localizacao, documentoValido, faixa, tentativa]);
  useEffect(() => {
    if (!pelaDistancia || (passo !== 'entrega' && passo !== 'pagamento') || cotacao?.chave === chaveCotacao) return;
    let valendo = true;
    setFalhouCotacao(null);
    pedir<CotacaoEntrega>(`${codigo}/entrega`, { endereco: { ...endereco, localizacao }, documento: documentoValido, agendamento: faixa })
      .then((valor) => valendo && setCotacao({ chave: chaveCotacao, valor }))
      .catch((x) => valendo && setFalhouCotacao((x as ErroLoja).message));
    return () => {
      valendo = false;
    };
  }, [pelaDistancia, passo, chaveCotacao, cotacao?.chave]); // eslint-disable-line react-hooks/exhaustive-deps
  const cotacaoValida = cotacao?.chave === chaveCotacao ? cotacao.valor : null;
  /** Nulo: ainda calculando. */
  const precoDe = (m: ModalidadeEntrega): number | null => {
    if (!catalogo.taxaPorDistancia || m === 'RETIRADA') return catalogo.modalidades.find((x) => x.modalidade === m)?.precoCentavos ?? 0;
    return cotacaoValida?.modalidades.find((x) => x.modalidade === m)?.precoCentavos ?? null;
  };
  const textoDoPreco = (v: number | null) => (v === null ? (falhouCotacao ? '—' : 'Calculando…') : v ? formatarCentavos(v) : 'Grátis');
  const taxaCotada = precoDe(escolhida);
  const taxa = taxaCotada ?? 0;
  const total = subtotal + taxa;
  const faixasPorDia = useMemo(() => {
    const m = new Map<string, FaixaAgendamento[]>();
    for (const f of catalogo.faixas) m.set(f.data, [...(m.get(f.data) ?? []), f]);
    return m;
  }, [catalogo.faixas]);
  const problemaEntrega = escolhida === 'AGENDADA' && !faixa ? 'Escolha o dia e o horário da entrega.' : taxaCotada === null ? (falhouCotacao ?? 'Calculando a taxa de entrega…') : null;

  // 4. Pagamento --------------------------------------------------------------------------------
  const trocoPara_ = semTroco || pagamento !== 'DINHEIRO' ? null : centavosDe(trocoTexto);
  const troco = trocoPara_ === null ? null : trocoPara(total, trocoPara_);
  const problemaPagamento = problemaEntrega ?? problemaNaLocalizacaoExigida(soLocalizacao, escolhida, comEndereco ? { ...endereco, localizacao } : null) ?? (pagamento === 'DINHEIRO' && !semTroco && (trocoPara_ === null || troco === null) ? `Diga para quanto é o troco (o total é ${formatarCentavos(total)}), ou marque que não precisa.` : null);

  const enviar = async () => {
    if (problemaPagamento || problemaDados) return;
    setEnviando(true);
    setErro(null);
    const corpo: NovoPedido = {
      itens: linhas.map((l) => ({ codigo: l.item.codigo, quantidade: l.quantidade, precoCentavos: l.item.precoCentavos, ...(l.observacao ? { observacao: l.observacao } : {}) })),
      nome: nome.trim(),
      telefone,
      modalidade: escolhida,
      endereco: comEndereco ? { ...endereco, localizacao } : null,
      agendamento: escolhida === 'AGENDADA' ? faixa : null,
      pagamento,
      trocoParaCentavos: trocoPara_,
      observacao: observacao.trim(),
      ...(documento.trim() ? { documento: documento.trim() } : {}),
      ...(catalogo.taxaPorDistancia && comEndereco ? { taxaVistaCentavos: taxa } : {}),
    };
    try {
      const r = await pedir<PedidoCriado>(`${codigo}/pedidos`, corpo);
      gravar(CHAVE_CLIENTE, { nome: nome.trim(), telefone, endereco: comEndereco ? { ...endereco, localizacao: undefined } : guardado.endereco });
      aoEnviar(r);
    } catch (e) {
      const x = e as ErroLoja;
      const corpoErro = x.corpo as { mudancas?: MudancaCarrinho[]; itens?: { codigo: string; quantidade: number }[]; taxaCentavos?: number } | null;
      const novaTaxa = corpoErro?.taxaCentavos;
      if (x.status === 409 && typeof novaTaxa === 'number' && cotacaoValida) {
        setCotacao({ chave: chaveCotacao, valor: { ...cotacaoValida, modalidades: cotacaoValida.modalidades.map((m) => (m.modalidade === escolhida ? { ...m, precoCentavos: novaTaxa } : m)) } });
        setErro(x.message);
      } else if (x.status === 409 && corpoErro?.mudancas) {
        setMudancas(corpoErro.mudancas);
        await aoMudanca(corpoErro.itens ?? []);
      } else setErro(x.message);
    } finally {
      setEnviando(false);
    }
  };

  const voltar: Record<Passo, { para: () => void; texto: string }> = {
    cliente: { para: aoVoltar, texto: 'Voltar ao carrinho' },
    endereco: { para: () => ir('cliente'), texto: 'Voltar' },
    formulario: { para: () => ir('endereco'), texto: soLocalizacao ? 'Voltar' : 'Outro endereço' },
    pino: { para: () => ir(doCelular ? 'formulario' : 'endereco'), texto: doCelular ? 'Voltar' : 'Outro endereço' },
    entrega: { para: () => ir(temEntrega ? 'endereco' : 'cliente'), texto: temEntrega ? 'Mudar o endereço' : 'Voltar' },
    pagamento: { para: () => ir('entrega'), texto: 'Mudar a entrega' },
  };
  const etapas = temEntrega ? ETAPAS : ETAPAS.filter((x) => x !== 'Endereço');
  const etapa = etapas.indexOf(ETAPAS[NUMERO_DA_ETAPA[passo]]);

  return (
    <main className="mx-auto max-w-2xl space-y-4 px-4 pb-10 pt-4" data-testid={`passo-${passo}`}>
      <Voltar
        aoClicar={() => {
          cancelar();
          setAvisoEndereco(null);
          voltar[passo].para();
        }}
      >
        {voltar[passo].texto}
      </Voltar>
      <ol className="flex gap-1.5" aria-label="Etapas do pedido">
        {etapas.map((x, i) => (
          <li key={x} aria-current={i === etapa ? 'step' : undefined} className={`flex-1 border-t-4 pt-1 text-xs ${i <= etapa ? 'border-blue-600 text-slate-900' : 'border-slate-200 text-slate-500'} ${i === etapa ? 'font-semibold' : ''}`}>
            {x}
          </li>
        ))}
      </ol>

      {passo === 'cliente' && (
        <Bloco titulo="Quem está comprando">
          <Rotulo texto={catalogo.pedeCpf ? 'CPF' : catalogo.pedeDocumento ? 'CPF ou CNPJ (opcional)' : 'CPF (opcional)'}>
            <input className={campo} inputMode="numeric" autoComplete="off" maxLength={18} placeholder="000.000.000-00" data-testid="loja-cpf" value={documento} onChange={(e) => setDocumento(mascaraDocumento(e.target.value, !!catalogo.pedeCpf))} />
            <span className="mt-1 block text-xs text-slate-500">{catalogo.pedeCpf ? 'Usamos para achar o seu cadastro e os seus endereços.' : `Usamos para achar os seus endereços${catalogo.pedeDocumento ? ' e para a nota fiscal' : ''}.`}</span>
          </Rotulo>
          <Rotulo texto="Nome">
            <input className={campo} autoComplete="name" maxLength={LIMITES_DADOS_PEDIDO.nome} value={nome} onChange={(e) => setNome(e.target.value)} />
          </Rotulo>
          <Rotulo texto="Celular (WhatsApp)">
            <input className={campo} type="tel" inputMode="tel" autoComplete="tel-national" placeholder="(11) 98765-4321" value={telefone} onChange={(e) => setTelefone(mascaraCelular(e.target.value))} />
          </Rotulo>
          {problemaDados && <p className="text-sm text-amber-700">{problemaDados}</p>}
          <button type="button" className={botaoPrincipal} disabled={!!problemaDados} onClick={() => ir(temEntrega ? 'endereco' : 'entrega')}>Continuar</button>
          <p className="text-xs text-slate-500">Seus dados são usados só para os seus pedidos em {catalogo.empresa}.</p>
        </Bloco>
      )}

      {passo === 'endereco' && (
        <Bloco titulo="Onde você quer receber?">
          {soLocalizacao && <p className="text-sm text-slate-700" data-testid="so-localizacao">A entrega é feita na localização do seu celular. Toque abaixo e permita o acesso quando o navegador pedir.</p>}
          <button type="button" disabled={!!ocupado} onClick={usarLocalizacao} className="w-full rounded-md border border-blue-600 px-3 py-3 text-sm font-medium text-blue-700 disabled:opacity-60">📍 Usar minha localização</button>
          {ocupado && (
            <p role="status" className="text-sm text-slate-600">
              {ocupado} <button type="button" className="ml-1 text-blue-700 underline" onClick={cancelar}>Cancelar</button>
            </p>
          )}
          {avisoEndereco && <p role="alert" className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">{avisoEndereco}</p>}
          {procurando && <p role="status" className="text-sm text-slate-600">Procurando os seus endereços…</p>}
          {!procurando && enderecos.length > 0 && <p className="text-sm font-medium text-slate-700">Seus endereços</p>}
          {!procurando &&
            enderecos.map((e) => (
              <button key={chaveDoEnderecoDoCliente(e)} type="button" disabled={!!ocupado} data-testid="loja-endereco-cadastro" className="block w-full rounded-md border border-slate-200 bg-white p-3 text-left text-sm hover:border-blue-600 disabled:opacity-60" onClick={() => escolher(e)}>
                {enderecoEmTexto(e)}
                {e.cep && <span className="text-slate-500">, CEP {mascaraCep(e.cep)}</span>}
              </button>
            ))}
          {!soLocalizacao && (
          <button
            type="button"
            disabled={!!ocupado}
            data-testid="loja-endereco-novo"
            className="flex w-full items-center gap-2 rounded-md border border-dashed border-slate-300 bg-white p-3 text-left text-sm font-medium text-blue-700 disabled:opacity-60"
            onClick={() => {
              setDoCelular(null);
              entregar();
              abrirFormulario(ENDERECO_VAZIO, null);
            }}
          >
            <span aria-hidden="true" className="flex h-6 w-6 items-center justify-center rounded-full border border-current text-base leading-none">+</span>
            Novo endereço
          </button>
          )}
          {temRetirada && (
            <button
              type="button"
              disabled={!!ocupado}
              className="w-full rounded-md border border-slate-200 p-3 text-left text-sm font-medium text-slate-700 disabled:opacity-60"
              onClick={() => {
                setRetirar(true);
                setModalidade('RETIRADA');
                ir('entrega');
              }}
            >
              Vou retirar na loja
            </button>
          )}
        </Bloco>
      )}

      {passo === 'formulario' && (
        <Bloco titulo="Endereço de entrega">
          {avisoEndereco && <p role="status" className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">{avisoEndereco}</p>}
          <Rotulo texto="CEP">
            <input
              className={campo}
              inputMode="numeric"
              autoComplete="postal-code"
              placeholder="00000-000"
              value={endereco.cep}
              onChange={(e) => {
                const cep = mascaraCep(e.target.value);
                setEndereco({ ...endereco, cep });
                if (cep.replace(/\D/g, '').length === 8) void buscarCep(cep);
              }}
            />
          </Rotulo>
          {cepSituacao && <p className="text-xs text-slate-600" role="status">{cepSituacao}</p>}
          <Rotulo texto="Rua">
            <input className={`${campo} read-only:bg-slate-100`} readOnly={fixo('rua')} autoComplete="address-line1" maxLength={LIMITES_DADOS_PEDIDO.rua} value={endereco.rua} onChange={(e) => setEndereco({ ...endereco, rua: e.target.value })} />
          </Rotulo>
          <div className="grid grid-cols-2 gap-3">
            <Rotulo texto="Número">
              <input className={campo} inputMode="numeric" disabled={endereco.semNumero} maxLength={LIMITES_DADOS_PEDIDO.numero} value={endereco.numero} onChange={(e) => setEndereco({ ...endereco, numero: e.target.value })} />
            </Rotulo>
            <label className="flex items-end gap-2 pb-3 text-sm">
              <input type="checkbox" checked={endereco.semNumero} onChange={(e) => setEndereco({ ...endereco, semNumero: e.target.checked, numero: '' })} /> Sem número
            </label>
          </div>
          <Rotulo texto="Complemento (opcional)">
            <input className={campo} autoComplete="address-line2" maxLength={LIMITES_DADOS_PEDIDO.complemento} placeholder="Apto, bloco, referência" value={endereco.complemento} onChange={(e) => setEndereco({ ...endereco, complemento: e.target.value })} />
          </Rotulo>
          <Rotulo texto="Bairro">
            <input className={campo} maxLength={LIMITES_DADOS_PEDIDO.bairro} value={endereco.bairro} onChange={(e) => setEndereco({ ...endereco, bairro: e.target.value })} />
          </Rotulo>
          <div className="grid grid-cols-[1fr_96px] gap-3">
            <Rotulo texto="Cidade">
              <input className={`${campo} read-only:bg-slate-100`} readOnly={fixo('cidade')} autoComplete="address-level2" maxLength={LIMITES_DADOS_PEDIDO.cidade} value={endereco.cidade} onChange={(e) => setEndereco({ ...endereco, cidade: e.target.value })} />
            </Rotulo>
            <Rotulo texto="Estado">
              <select className={`${campo} disabled:bg-slate-100`} disabled={fixo('uf')} value={endereco.uf} onChange={(e) => setEndereco({ ...endereco, uf: e.target.value })}>
                <option value="">UF</option>
                {UFS.map((u) => (
                  <option key={u} value={u}>{u}</option>
                ))}
              </select>
            </Rotulo>
          </div>
          {ocupado && <p role="status" className="text-sm text-slate-600">{ocupado}</p>}
          {problemaNoEndereco(endereco) && <p className="text-sm text-amber-700">{problemaNoEndereco(endereco)}</p>}
          <button type="button" className={botaoPrincipal} disabled={!!problemaNoEndereco(endereco) || !!ocupado} onClick={seguirDoFormulario}>Usar este endereço</button>
        </Bloco>
      )}

      {passo === 'pino' && catalogo.mapa && (
        <Bloco titulo="Confirme o local no mapa">
          <p className="text-sm font-medium">{enderecoEmTexto(endereco)}</p>
          <Suspense fallback={<p className="text-sm text-slate-600">Abrindo o mapa…</p>}>
            <MapaPino
              mapa={catalogo.mapa}
              ponto={pino.ponto}
              origem={pino.origem}
              aoConfirmar={(p) => {
                setLocalizacao({ latitude: p.lat, longitude: p.lon, precisaoMetros: 10 });
                ir('entrega');
              }}
            />
          </Suspense>
        </Bloco>
      )}

      {passo === 'entrega' && (
        <Bloco titulo="Como quer receber">
          {!retirar && <p className="text-sm text-slate-700" data-testid="endereco-escolhido">{enderecoEmTexto(endereco)}</p>}
          <div className="space-y-2">
            {opcoes.map((m) => (
              <label key={m.modalidade} className={`flex cursor-pointer items-center justify-between gap-3 rounded-md border p-3 ${escolhida === m.modalidade ? 'border-blue-600 bg-blue-50' : 'border-slate-200'}`}>
                <span className="flex items-center gap-2">
                  <input type="radio" name="modalidade" checked={escolhida === m.modalidade} onChange={() => setModalidade(m.modalidade)} />
                  <span className="text-sm font-medium">{ROTULO_MODALIDADE[m.modalidade].titulo}</span>
                </span>
                <span className="text-sm" data-testid={`taxa-${m.modalidade}`}>{textoDoPreco(precoDe(m.modalidade))}</span>
              </label>
            ))}
          </div>
          {escolhida === 'RETIRADA' && catalogo.enderecoRetirada && (
            <div className="space-y-1.5">
              <p className="text-sm text-slate-700">Retire em: <strong>{catalogo.enderecoRetirada}</strong></p>
              <BotaoMapa endereco={catalogo.enderecoRetirada} ponto={catalogo.localRetirada} />
            </div>
          )}
          {escolhida === 'AGENDADA' && (
            <Rotulo texto="Dia e horário da entrega">
              <select className={campo} value={faixa ? `${faixa.data}|${faixa.inicio}` : ''} onChange={(e) => setFaixa(catalogo.faixas.find((f) => `${f.data}|${f.inicio}` === e.target.value) ?? null)}>
                <option value="">Escolher…</option>
                {[...faixasPorDia.entries()].map(([data, fs]) => (
                  <optgroup key={data} label={textoDataAgendamento(data, catalogo.hoje)}>
                    {fs.map((f) => (
                      <option key={f.inicio} value={`${f.data}|${f.inicio}`}>{textoFaixa(f, catalogo.hoje)}</option>
                    ))}
                  </optgroup>
                ))}
              </select>
              {catalogo.faixas.length === 0 && <p className="mt-1 text-xs text-amber-700">Não há horários livres para agendar.</p>}
            </Rotulo>
          )}
          {problemaEntrega && <p className="text-sm text-amber-700">{problemaEntrega}</p>}
          {falhouCotacao && taxaCotada === null && (
            <button type="button" className="text-sm font-medium text-blue-700 underline" onClick={() => setTentativa((n) => n + 1)}>Calcular a taxa de novo</button>
          )}
          <button type="button" className={botaoPrincipal} disabled={!!problemaEntrega} onClick={() => ir('pagamento')}>Continuar</button>
        </Bloco>
      )}

      {passo === 'pagamento' && (
        <>
          <Bloco titulo="Pagamento na entrega">
            <div className="grid grid-cols-3 gap-2">
              {FORMAS_PAGAMENTO.map((f) => (
                <label key={f} className={`flex cursor-pointer items-center justify-center rounded-md border p-2.5 text-center text-sm ${pagamento === f ? 'border-blue-600 bg-blue-50 font-medium' : 'border-slate-200'}`}>
                  <input type="radio" name="pagamento" className="sr-only" checked={pagamento === f} onChange={() => setPagamento(f)} />
                  {ROTULO_PAGAMENTO[f]}
                </label>
              ))}
            </div>
            {pagamento === 'DINHEIRO' && (
              <div className="space-y-2">
                <Rotulo texto="Troco para quanto?">
                  <input className={campo} inputMode="decimal" disabled={semTroco} placeholder="R$ 100,00" value={trocoTexto} onChange={(e) => setTrocoTexto(e.target.value.replace(/^R\$\s*/i, ''))} />
                </Rotulo>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={semTroco} onChange={(e) => setSemTroco(e.target.checked)} /> Não preciso de troco
                </label>
                {troco !== null && <p className="text-sm text-emerald-800" data-testid="troco">Seu troco: <strong>{formatarCentavos(troco)}</strong></p>}
                {trocoPara_ !== null && troco === null && <p className="text-sm text-amber-700">O valor precisa cobrir o total de {formatarCentavos(total)}.</p>}
              </div>
            )}
            <p className="text-xs text-slate-500">O pagamento é feito na entrega ou na retirada. A forma escolhida aqui é só para a loja se preparar.</p>
          </Bloco>

          <Bloco titulo="Observação (opcional)">
            <textarea aria-label="Observação" className={campo} rows={2} maxLength={LIMITES_DADOS_PEDIDO.observacao} placeholder="Ex.: tocar o interfone" value={observacao} onChange={(e) => setObservacao(e.target.value)} />
          </Bloco>

          <Bloco titulo="Resumo">
            {comEndereco && <p className="text-sm text-slate-700">{enderecoEmTexto(endereco)}</p>}
            {escolhida === 'AGENDADA' && faixa && <p className="text-sm text-slate-700">{textoFaixa(faixa, catalogo.hoje)}</p>}
            <dl className="space-y-1 text-sm">
              <Linha rotulo={`Produtos (${unidadesDe(linhas)})`} valor={formatarCentavos(subtotal)} />
              <Linha rotulo={ROTULO_MODALIDADE[escolhida].titulo} valor={textoDoPreco(taxaCotada)} />
              <Linha rotulo="Total" valor={formatarCentavos(total)} forte />
            </dl>
          </Bloco>

          {mudancas.length > 0 && (
            <div role="alert" className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
              <p className="font-medium">Alguns produtos mudaram desde que você os escolheu:</p>
              <ul className="mt-1 list-disc pl-5">
                {mudancas.map((m) => (
                  <li key={`${m.codigo}-${m.tipo}`}>{textoDaMudanca(m)}</li>
                ))}
              </ul>
              <p className="mt-1">O carrinho já foi atualizado. Confira o total e envie de novo.</p>
            </div>
          )}
          {erro && <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-800">{erro}</p>}
          {problemaPagamento && <p className="text-sm text-amber-700">{problemaPagamento}</p>}
          <button type="button" disabled={!!problemaPagamento || enviando || linhas.length === 0} onClick={() => void enviar()} className={botaoPrincipal}>
            {enviando ? 'Enviando…' : `Enviar pedido · ${formatarCentavos(total)}`}
          </button>
        </>
      )}
    </main>
  );
}
