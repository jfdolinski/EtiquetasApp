import { formatarCentavos, LIMITES_DADOS_PEDIDO, MAX_ITENS_CARRINHO, normalizarCep, quantidadeValida, ROTULO_PAGAMENTO, UFS, type ColunasCatalogo, type EnderecoPedido, type FormaPagamento, type ItemConferido, type ModalidadeEntrega, type SituacaoPedido } from './pedidos';
import { LIMITE_MOTIVO_CANCELAMENTO, situacaoFinal } from './pedidos-painel';
import type { Registro } from './etiquetas/tipos';
import { normalizarCnpj, validarCnpj } from './cnpj';
import { cpfValido } from './entregas';

/**
 * Integração com o FarmaERP (ERP de farmácia), contrato em docs/FARMAERP.md. Cada filial do FarmaERP
 * é uma empresa do Flow, com a própria chave. Vendas do balcão com entrega sobem como entregas
 * (`pedidos_erp_entrega`, origem FARMAERP); os pedidos do Flow descem como orçamento no caixa.
 */

export const PREFIXO_CHAVE_FARMAERP = 'flw_';
export const LIMITE_POR_MINUTO_FARMAERP = 120;
/** O webhook tenta de novo por até 24 h. */
export const HORAS_WEBHOOK_FARMAERP = 24;
/** Espera depois de cada tentativa (a última se repete até as 24 h). */
export const ESPERAS_WEBHOOK_FARMAERP_MS = [30_000, 60_000, 2 * 60_000, 5 * 60_000, 15 * 60_000, 30 * 60_000, 60 * 60_000];
export const DIAS_REGISTRO_FARMAERP = 30;

/** Espera depois de `tentativas` envios, ou null quando passaram das 24 h desde que o aviso nasceu. */
export function esperaDoWebhookFarmaerp(tentativas: number, criadoEm: Date, agora: Date): number | null {
  const espera = ESPERAS_WEBHOOK_FARMAERP_MS[Math.min(Math.max(tentativas - 1, 0), ESPERAS_WEBHOOK_FARMAERP_MS.length - 1)];
  return agora.getTime() + espera - criadoEm.getTime() > HORAS_WEBHOOK_FARMAERP * 3_600_000 ? null : espera;
}

// Decimais em texto ---------------------------------------------------------------------------

const DECIMAL = /^\d{1,9}(\.\d{1,4})?$/;

/** "57.80" → 5780, sem conta de ponto flutuante; mais de 2 casas arredonda pela terceira. */
export function centavosDoDecimal(texto: unknown): number | null {
  if (typeof texto !== 'string' || !DECIMAL.test(texto.trim())) return null;
  const [inteiro, frac = ''] = texto.trim().split('.');
  const casas = (frac + '000').slice(0, 3);
  const base = Number(inteiro) * 100 + Number(casas.slice(0, 2));
  return Number(casas[2]) >= 5 ? base + 1 : base;
}

/** 1290 → "12.90". */
export function decimalDosCentavos(centavos: number): string {
  const n = Math.round(centavos);
  const sinal = n < 0 ? '-' : '';
  const a = Math.abs(n);
  return `${sinal}${Math.floor(a / 100)}.${String(a % 100).padStart(2, '0')}`;
}

export const decimalValido = (texto: unknown): texto is string => typeof texto === 'string' && DECIMAL.test(texto.trim());

// Entrega (FarmaERP → Flow) ------------------------------------------------------------------

export interface ItemVendaFarmaerp {
  description: string;
  quantity: string;
}

export const FORMAS_PAGAMENTO_FARMAERP = ['cash', 'credit_card', 'debit_card', 'pix'] as const;
export type FormaPagamentoFarmaerp = (typeof FORMAS_PAGAMENTO_FARMAERP)[number];
export const ROTULO_FORMA_FARMAERP: Record<FormaPagamentoFarmaerp, string> = { cash: 'em dinheiro', credit_card: 'no cartão de crédito', debit_card: 'no cartão de débito', pix: 'no Pix' };
export const MODOS_FARMAERP = ['normal', 'express', 'scheduled'] as const;
export type ModoFarmaerp = (typeof MODOS_FARMAERP)[number];

export interface EntregaFarmaerp {
  id: string;
  sale: { code: string; sold_at: string; total: string; items: ItemVendaFarmaerp[] };
  recipient?: { name?: string | null; phone?: string | null } | null;
  address: string;
  /** Versão 2: ponto de referência. */
  reference?: string | null;
  note?: string | null;
  /** Versão 2 (sem o campo, normal). */
  mode?: ModoFarmaerp;
  scheduled_for?: string | null;
  /** Versão 2: taxa de entrega cobrada na venda. */
  fee?: string;
  paid: boolean;
  amount_to_collect: string;
  /** Versão 2: como o cliente paga. */
  payment?: {
    on_delivery: boolean;
    methods: { method: FormaPagamentoFarmaerp; amount: string }[];
    change_for?: string | null;
    change_out?: string | null;
  };
}

/** O que o Flow guarda da venda (em `dados.farmaerp`); só a empresa vê os itens. */
export interface VendaFarmaerp {
  entregaId: string;
  venda: string;
  vendidaEm: string;
  totalCentavos: number;
  itens: { descricao: string; quantidade: string }[];
  pago: boolean;
  cobrarCentavos: number;
  /** Versão 2 (vendas antigas não têm). */
  modo?: ModoFarmaerp;
  agendadaPara?: string | null;
  taxaCentavos?: number | null;
  referencia?: string | null;
  pagamento?: {
    naEntrega: boolean;
    formas: { forma: FormaPagamentoFarmaerp; centavos: number }[];
    trocoParaCentavos: number | null;
    levarTrocoCentavos: number | null;
  } | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ehUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);
const textoOuVazio = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** Código do erro (até 40 de [A-Z0-9_]) ou null. Só recusa o que é inválido de verdade. */
export function problemaNaEntregaFarmaerp(c: unknown): string | null {
  if (!c || typeof c !== 'object') return 'INVALID_BODY';
  const e = c as Partial<EntregaFarmaerp>;
  if (!ehUuid(e.id)) return 'INVALID_ID';
  const s = e.sale;
  if (!s || typeof s !== 'object') return 'INVALID_SALE';
  if (typeof s.code !== 'string' || !s.code.trim() || s.code.length > 60) return 'INVALID_SALE_CODE';
  if (typeof s.sold_at !== 'string' || Number.isNaN(new Date(s.sold_at).getTime())) return 'INVALID_SOLD_AT';
  if (!decimalValido(s.total)) return 'INVALID_TOTAL';
  if (!Array.isArray(s.items) || s.items.length > 500) return 'INVALID_ITEMS';
  for (const i of s.items) if (!i || typeof i.description !== 'string' || i.description.length > 300 || !decimalValido(i.quantity)) return 'INVALID_ITEMS';
  const endereco = textoOuVazio(e.address);
  if (endereco.length < 5 || endereco.length > 300) return 'INVALID_ADDRESS';
  if (e.recipient != null && typeof e.recipient !== 'object') return 'INVALID_RECIPIENT';
  if (e.recipient?.name != null && (typeof e.recipient.name !== 'string' || e.recipient.name.length > 120)) return 'INVALID_RECIPIENT';
  if (e.recipient?.phone != null && (typeof e.recipient.phone !== 'string' || e.recipient.phone.length > 30)) return 'INVALID_PHONE';
  if (e.note != null && (typeof e.note !== 'string' || e.note.length > 500)) return 'INVALID_NOTE';
  if (typeof e.paid !== 'boolean') return 'INVALID_PAID';
  if (!decimalValido(e.amount_to_collect)) return 'INVALID_AMOUNT_TO_COLLECT';
  // Versão 2: tudo opcional (o FarmaERP antigo não manda), mas o que vier precisa estar no formato.
  if (e.reference != null && (typeof e.reference !== 'string' || e.reference.length > 300)) return 'INVALID_REFERENCE';
  if (e.mode != null && !MODOS_FARMAERP.includes(e.mode)) return 'INVALID_MODE';
  if (e.scheduled_for != null && (typeof e.scheduled_for !== 'string' || e.scheduled_for.length > 40 || Number.isNaN(new Date(e.scheduled_for).getTime()))) return 'INVALID_SCHEDULED_FOR';
  if (e.mode === 'scheduled' && !e.scheduled_for) return 'INVALID_SCHEDULED_FOR';
  if (e.fee != null && !decimalValido(e.fee)) return 'INVALID_FEE';
  if (e.payment != null) {
    const p = e.payment;
    if (typeof p !== 'object' || typeof p.on_delivery !== 'boolean' || !Array.isArray(p.methods) || p.methods.length > 10) return 'INVALID_PAYMENT';
    for (const m of p.methods) if (!m || !FORMAS_PAGAMENTO_FARMAERP.includes(m.method) || !decimalValido(m.amount)) return 'INVALID_PAYMENT';
    if (p.change_for != null && !decimalValido(p.change_for)) return 'INVALID_PAYMENT';
    if (p.change_out != null && !decimalValido(p.change_out)) return 'INVALID_PAYMENT';
  }
  return null;
}

export function vendaDaEntrega(e: EntregaFarmaerp): VendaFarmaerp {
  return {
    entregaId: e.id.toLowerCase(),
    venda: e.sale.code.trim(),
    vendidaEm: new Date(e.sale.sold_at).toISOString(),
    totalCentavos: centavosDoDecimal(e.sale.total) ?? 0,
    itens: e.sale.items.map((i) => ({ descricao: i.description.trim(), quantidade: i.quantity.trim() })),
    pago: e.paid,
    cobrarCentavos: centavosDoDecimal(e.amount_to_collect) ?? 0,
    modo: e.mode ?? 'normal',
    agendadaPara: e.mode === 'scheduled' && e.scheduled_for ? new Date(e.scheduled_for).toISOString() : null,
    taxaCentavos: e.fee != null ? centavosDoDecimal(e.fee) : null,
    referencia: textoOuVazio(e.reference).slice(0, 300) || null,
    pagamento: e.payment
      ? {
          naEntrega: e.payment.on_delivery,
          formas: e.payment.methods.map((m) => ({ forma: m.method, centavos: centavosDoDecimal(m.amount) ?? 0 })).filter((m) => m.centavos > 0),
          trocoParaCentavos: e.payment.change_for != null ? centavosDoDecimal(e.payment.change_for) : null,
          levarTrocoCentavos: e.payment.change_out != null ? centavosDoDecimal(e.payment.change_out) : null,
        }
      : null,
  };
}

const reais = (c: number) => `R$ ${decimalDosCentavos(c).replace('.', ',')}`;

/**
 * O combinado do pagamento em palavras, para o entregador e a tela: "O cliente vai pagar R$ 35,30 em
 * dinheiro e R$ 30,00 no cartão de crédito. Leve R$ 14,70 de troco (troco para R$ 50,00)." Venda da
 * versão 1 (sem `payment`): o valor a cobrar, como antes.
 */
export function textoDoPagamentoFarmaerp(v: Pick<VendaFarmaerp, 'pago' | 'cobrarCentavos' | 'pagamento'>): string {
  const p = v.pagamento;
  if (!p) return v.pago || v.cobrarCentavos <= 0 ? 'Já pago na loja, nada a cobrar.' : `Cobrar na entrega: ${reais(v.cobrarCentavos)}.`;
  if (!p.naEntrega || p.formas.length === 0) {
    return v.pago || v.cobrarCentavos <= 0 ? 'Já pago na loja, nada a cobrar.' : `Cobrar na entrega: ${reais(v.cobrarCentavos)}.`;
  }
  const partes = p.formas.map((f) => `${reais(f.centavos)} ${ROTULO_FORMA_FARMAERP[f.forma]}`);
  const lista = partes.length === 1 ? partes[0] : `${partes.slice(0, -1).join(', ')} e ${partes[partes.length - 1]}`;
  let texto = `O cliente vai pagar ${lista}.`;
  if (p.levarTrocoCentavos && p.levarTrocoCentavos > 0) {
    texto += ` Leve ${reais(p.levarTrocoCentavos)} de troco${p.trocoParaCentavos ? ` (troco para ${reais(p.trocoParaCentavos)})` : ''}.`;
  } else if (p.trocoParaCentavos) texto += ` Troco para ${reais(p.trocoParaCentavos)}.`;
  return texto;
}

/** Coleta da agendada: 30 min antes do horário combinado com o cliente. */
export const MINUTOS_COLETA_ANTES_FARMAERP = 30;

/** Para quando agendar a chamada: só se der para respeitar a antecedência mínima; senão, chama já. */
export function agendamentoDaVenda(v: Pick<VendaFarmaerp, 'agendadaPara'>, agora: Date): string | null {
  if (!v.agendadaPara) return null;
  const coleta = new Date(v.agendadaPara).getTime() - MINUTOS_COLETA_ANTES_FARMAERP * 60_000;
  return coleta >= agora.getTime() + 15 * 60_000 && coleta <= agora.getTime() + 30 * 86_400_000 ? new Date(coleta).toISOString() : null;
}

/**
 * Instruções da parada do cliente (o entregador vê): o pagamento em palavras, a referência e o recado.
 * Venda paga na loja sem recado diz só isso.
 */
export function observacaoDaEntrega(e: EntregaFarmaerp): string {
  const v = vendaDaEntrega(e);
  const ref = textoOuVazio(e.reference);
  const partes = [
    v.modo === 'express' ? 'Entrega expressa.' : '',
    textoDoPagamentoFarmaerp(v),
    ref ? `Referência: ${ref}.` : '',
    textoOuVazio(e.note),
  ];
  return partes.filter(Boolean).join(' ').slice(0, 300);
}

export const rotuloDaVenda = (venda: string) => `FarmaERP · venda ${venda}`;

// Situação para o webhook --------------------------------------------------------------------

export type StatusEntregaFarmaerp = 'assigned' | 'accepted' | 'out_for_delivery' | 'delivered' | 'failed' | 'cancelled';

/** O que se sabe da entrega no Flow, para dizer a situação ao FarmaERP. */
export interface EstadoEntregaFarmaerp {
  cancelada: boolean;
  chamada: null | {
    situacao: string;
    comEntregador: boolean;
    coletada: boolean;
    /** Houve devolução à loja. */
    devolvida: boolean;
    /** Esta entrega já foi feita (destino principal concluído ou a parada dela entregue). */
    entregue: boolean;
    /** Versão 2 (romaneio): o número da chamada e o nome do entregador. */
    numero?: number;
    entregadorNome?: string | null;
  };
}

/** Romaneio do aviso (versão 2): a chamada é o romaneio; o entregador, quando há. */
export interface RomaneioFarmaerp {
  code?: string;
  driver?: string;
}

export function romaneioParaFarmaerp(e: EstadoEntregaFarmaerp): RomaneioFarmaerp | null {
  const c = e.chamada;
  if (!c || c.situacao === 'CANCELADA' || c.numero == null) return null;
  return { code: `C-${c.numero}`.slice(0, 40), ...(c.entregadorNome?.trim() ? { driver: c.entregadorNome.trim().slice(0, 120) } : {}) };
}

/** O que fica em `webhook_estado`: a situação e o romaneio; mudou um dos dois, sai aviso. */
export const estadoDoAviso = (status: StatusEntregaFarmaerp, r: RomaneioFarmaerp | null) => (r ? `${status}|${r.code ?? ''}|${r.driver ?? ''}` : status);
/** A situação dentro de `webhook_estado` (gravado antes só com ela). */
export const statusDoEstado = (estado: string | null) => (estado ? (estado.split('|')[0] as StatusEntregaFarmaerp) : null);

/** null = nada a avisar (esperando entregador ou chamada cancelada que volta a ser chamada). */
export function statusParaFarmaerp(e: EstadoEntregaFarmaerp): StatusEntregaFarmaerp | null {
  if (e.cancelada) return 'cancelled';
  const c = e.chamada;
  if (!c || c.situacao === 'CANCELADA') return null;
  // Versão 2: entrou numa chamada, ainda sem entregador.
  if (c.situacao === 'ABERTA') return 'assigned';
  if (c.entregue) return 'delivered';
  if (c.devolvida) return 'failed';
  if (c.situacao === 'CONCLUIDA') return 'failed';
  if (c.coletada) return 'out_for_delivery';
  return c.comEntregador ? 'accepted' : null;
}

export const STATUS_FINAIS_FARMAERP: StatusEntregaFarmaerp[] = ['delivered', 'failed', 'cancelled'];

// Problema da entrega (aviso delivery.problem) --------------------------------------------------

/**
 * Por que a entrega parou antes de virar chamada. `farmaerp` = o FarmaERP corrige (manda o endereço de
 * novo por POST /deliveries/{id}/address); `flow` = a loja corrige no Flow.
 */
export const PROBLEMAS_ENTREGA_FARMAERP = {
  ADDRESS_NOT_FOUND: {
    corrige: 'farmaerp',
    mensagem: 'O endereço do cliente não foi encontrado no mapa.',
    correcao: 'Confira no cadastro do cliente a rua, o número (ou S/N), o bairro, a cidade, a UF e o CEP, e mande o endereço corrigido. Formato que o mapa encontra: "Rua Exemplo, 123, Bairro, Cidade, UF, 00000-000". Deixe o complemento fora da linha.',
  },
  STORE_ORIGIN_MISSING: {
    corrige: 'flow',
    mensagem: 'A loja ainda não marcou no Flow o ponto de onde saem as entregas.',
    correcao: 'A loja precisa marcar o ponto de partida em Entregas › Configuração, no Flow, e chamar o entregador pela tela Pedidos do ERP.',
  },
  CALL_FAILED: {
    corrige: 'flow',
    mensagem: 'O Flow não conseguiu abrir a chamada do entregador.',
    correcao: 'A loja precisa conferir a entrega na tela Pedidos do ERP, no Flow, e chamar o entregador à mão.',
  },
} as const;
export type ProblemaEntregaFarmaerp = keyof typeof PROBLEMAS_ENTREGA_FARMAERP;
export const ehProblemaEntregaFarmaerp = (v: unknown): v is ProblemaEntregaFarmaerp => typeof v === 'string' && v in PROBLEMAS_ENTREGA_FARMAERP;

export interface ProblemaParaFarmaerp {
  code: ProblemaEntregaFarmaerp;
  fixed_in: 'farmaerp' | 'flow';
  message: string;
  fix: string;
  /** Detalhe do Flow (só em CALL_FAILED): o motivo que a chamada deu. */
  detail?: string;
}

/** O problema que vale agora: só enquanto a entrega espera (sem chamada e sem cancelamento). */
export function problemaAtualFarmaerp(l: { problema: string | null; chamadaId: string | null; canceladoEm: unknown; situacao: string }): ProblemaEntregaFarmaerp | null {
  if (l.chamadaId || l.canceladoEm || l.situacao !== 'PENDENTE') return null;
  return ehProblemaEntregaFarmaerp(l.problema) ? l.problema : null;
}

export function problemaParaFarmaerp(code: ProblemaEntregaFarmaerp, detalhe?: string | null): ProblemaParaFarmaerp {
  const p = PROBLEMAS_ENTREGA_FARMAERP[code];
  const d = (detalhe ?? '').trim().slice(0, 300);
  return { code, fixed_in: p.corrige, message: p.mensagem, fix: p.correcao, ...(code === 'CALL_FAILED' && d ? { detail: d } : {}) };
}

/** Corpo de POST /deliveries/{id}/address: o mesmo limite do `address` da criação. */
export function problemaNoEnderecoCorrigidoFarmaerp(corpo: unknown): string | null {
  if (!corpo || typeof corpo !== 'object') return 'INVALID_BODY';
  const endereco = textoOuVazio((corpo as { address?: unknown }).address);
  return endereco.length < 5 || endereco.length > 300 ? 'INVALID_ADDRESS' : null;
}

// Pedidos (Flow → FarmaERP) ------------------------------------------------------------------

export const RESULTADOS_ACK = ['created', 'cancelled', 'already_sold', 'rejected'] as const;
export type ResultadoAck = (typeof RESULTADOS_ACK)[number];

export const ROTULO_RESULTADO_ACK: Record<ResultadoAck, string> = {
  created: 'Orçamento criado',
  cancelled: 'Orçamento cancelado',
  already_sold: 'Já vendido no caixa',
  rejected: 'Recusado pelo FarmaERP',
};

export interface AckPedido {
  /** Situação que o FarmaERP confirmou: new (criou ou recusou) ou cancelled. */
  status: 'new' | 'cancelled' | null;
  resultado: ResultadoAck | null;
}

/**
 * O pedido pode descer para o FarmaERP: a loja aceitou no Flow (em separação ou adiante) e nenhuma
 * alteração espera o cliente. Pedido recebido fica no Flow até alguém aceitar; com alteração em aberto,
 * até o cliente responder.
 */
export function pedidoLiberadoFarmaerp(p: { situacao: string; propostaEm: Date | string | null }): boolean {
  return (SITUACOES_LIBERADAS_FARMAERP as readonly string[]).includes(p.situacao) && !p.propostaEm;
}

/** Situações em que o pedido pode descer (filtro no banco antes de `pedidoLiberadoFarmaerp`). */
export const SITUACOES_LIBERADAS_FARMAERP = ['EM_SEPARACAO', 'PRONTO', 'CONCLUIDO'] as const;

/**
 * Pendente para o FarmaERP: liberado (`pedidoLiberadoFarmaerp`) e nunca confirmado; ou cancelado no
 * Flow sem confirmação do cancelamento, quando pode ter descido (`desceu`: foi aceito ou já foi
 * avisado) e o FarmaERP chegou a criar o orçamento (ou nunca respondeu). Cancelado antes de aceitar
 * nunca desceu: nada vai.
 */
export function pedidoPendenteFarmaerp(p: { cancelado: boolean; liberado: boolean; desceu: boolean }, ack: AckPedido): 'new' | 'cancelled' | null {
  if (!p.cancelado) return ack.status === null && p.liberado ? 'new' : null;
  if (ack.status === 'cancelled') return null;
  if (ack.status === null) return p.desceu ? 'cancelled' : null;
  return ack.resultado === 'created' ? 'cancelled' : null;
}

/** O ack com `cancelled` confirma o cancelamento; os outros, o pedido novo. */
export const statusDoAck = (r: ResultadoAck): 'new' | 'cancelled' => (r === 'cancelled' ? 'cancelled' : 'new');

export interface PedidoFarmaerp {
  id: string;
  status: 'new' | 'cancelled';
  fulfillment: 'delivery' | 'pickup';
  delivery_address?: string;
  prepaid: boolean;
  note: string;
  customer: {
    name: string;
    document: string | null;
    phone: string | null;
    email: string | null;
    /** Código do cadastro no FarmaERP achado pelo CPF ao fazer o pedido; nulo sem cadastro ou sem consulta. */
    code: string | null;
    /** true: achou o cadastro; false: não achou (o FarmaERP cadastra com estes dados); null: não deu para consultar. */
    found: boolean | null;
    /** Endereço em partes, para o cadastro (só na entrega). */
    address?: EnderecoClienteFarmaerp;
  };
  items: { barcode: string | null; product_code: string | null; quantity: string; unit_price: string }[];
}

export interface EnderecoClienteFarmaerp {
  postal_code: string | null;
  street: string;
  number: string | null;
  complement: string | null;
  district: string | null;
  city: string;
  state: string;
}

export function enderecoDoCliente(e: EnderecoPedido): EnderecoClienteFarmaerp {
  const cep = (e.cep ?? '').replace(/\D/g, '');
  return {
    postal_code: cep.length === 8 ? cep : null,
    street: (e.rua ?? '').trim(),
    number: e.semNumero ? null : (e.numero ?? '').trim() || null,
    complement: (e.complemento ?? '').trim() || null,
    district: (e.bairro ?? '').trim() || null,
    city: (e.cidade ?? '').trim(),
    state: (e.uf ?? '').trim().toUpperCase(),
  };
}

// Cliente do pedido no cadastro do FarmaERP ---------------------------------------------------

/** O que a busca pelo CPF achou, guardado no pedido (`pedidos.cliente_farmaerp`). */
export type BuscaClienteFarmaerp = 'ENCONTRADO' | 'NAO_ENCONTRADO' | 'FALHOU';
export interface ClienteFarmaerp {
  busca: BuscaClienteFarmaerp;
  /** Código do cadastro no FarmaERP, quando achou. */
  codigo: string | null;
  em: string;
}

export const MENSAGEM_CPF_OBRIGATORIO = 'Informe o seu CPF. Se o campo não aparece, atualize a página.';

/** CPF só com os dígitos, ou nulo se não for válido. */
export function cpfDoCliente(v: string | null | undefined): string | null {
  const d = (v ?? '').replace(/\D/g, '');
  return cpfValido(d) ? d : null;
}

export const urlDosClientesFarmaerp = (apiUrl: string, filialId: string) => `${apiUrl.replace(/\/+$/, '')}/integrations/flow/branches/${filialId}/customers/lookup`;

/**
 * Resposta da busca do cliente: `{ "customer": { "code": "123" } }` ou `{ "customer": null }`.
 * Devolve o código, null (não achou) ou undefined (resposta fora do contrato).
 */
export function clienteDaRespostaFarmaerp(json: unknown): string | null | undefined {
  if (!json || typeof json !== 'object' || Array.isArray(json) || !('customer' in json)) return undefined;
  const c = (json as { customer: unknown }).customer;
  if (c === null) return null;
  if (!c || typeof c !== 'object' || Array.isArray(c)) return undefined;
  const code = (c as { code?: unknown }).code;
  const texto = typeof code === 'number' && Number.isSafeInteger(code) ? String(code) : typeof code === 'string' ? code.trim() : '';
  return /^[A-Za-z0-9._-]{1,40}$/.test(texto) ? texto : undefined;
}

/** Até quantos endereços do cadastro a loja mostra para o cliente escolher. */
export const MAX_ENDERECOS_CLIENTE_FARMAERP = 10;

/**
 * Endereços do cadastro na resposta da busca (`customer.addresses`, o principal primeiro), no formato
 * da loja. Sem número ou "S/N" vira "sem número"; a referência vai junto do complemento. Endereço sem
 * rua ou cidade, ou repetido, fica de fora; o cliente completa o que faltar (CEP, bairro) na página.
 */
export function enderecosDaRespostaFarmaerp(json: unknown): EnderecoPedido[] {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return [];
  const c = (json as { customer?: unknown }).customer;
  if (!c || typeof c !== 'object' || Array.isArray(c)) return [];
  const lista = (c as { addresses?: unknown }).addresses;
  if (!Array.isArray(lista)) return [];
  const L = LIMITES_DADOS_PEDIDO;
  const texto = (v: unknown, max: number) => (typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\s+/g, ' ').trim().slice(0, max) : '');
  const vistos = new Set<string>();
  const saida: EnderecoPedido[] = [];
  for (const a of lista) {
    if (saida.length >= MAX_ENDERECOS_CLIENTE_FARMAERP) break;
    if (!a || typeof a !== 'object' || Array.isArray(a)) continue;
    const x = a as Record<string, unknown>;
    const rua = texto(x.street, L.rua);
    const cidade = texto(x.city, L.cidade);
    if (!rua || !cidade) continue;
    const numeroLido = texto(x.number ?? x.street_number, 20);
    const semNumero = !numeroLido || /^s\.?\s*\/?\s*n\.?[º°o]?$|^sem\s+n[uú]mero$/i.test(numeroLido);
    const uf = texto(x.state, 2).toUpperCase();
    const complemento = [texto(x.complement, L.complemento), texto(x.reference, L.complemento)].filter(Boolean).join('. ').slice(0, L.complemento);
    const e: EnderecoPedido = {
      cep: normalizarCep(texto(x.postal_code, 20)) ?? '',
      rua,
      numero: semNumero ? '' : numeroLido.slice(0, L.numero),
      semNumero,
      complemento,
      bairro: texto(x.district, L.bairro),
      cidade,
      uf: (UFS as readonly string[]).includes(uf) ? uf : '',
    };
    const chave = [e.cep, e.rua, e.numero, e.complemento].join('|').toLowerCase();
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    saida.push(e);
  }
  return saida;
}

/** O que o pedido guardou da busca, lido do JSON do banco (fora do formato = não consultado). */
export function clienteFarmaerpGuardado(v: unknown): ClienteFarmaerp | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const c = v as Partial<ClienteFarmaerp>;
  if (!['ENCONTRADO', 'NAO_ENCONTRADO', 'FALHOU'].includes(c.busca as string) || typeof c.em !== 'string') return null;
  return { busca: c.busca as BuscaClienteFarmaerp, codigo: c.busca === 'ENCONTRADO' && typeof c.codigo === 'string' ? c.codigo : null, em: c.em };
}

export function enderecoEmTexto(e: EnderecoPedido): string {
  const rua = [e.rua, e.semNumero ? 's/n' : e.numero].filter(Boolean).join(', ');
  const cidade = [e.cidade, e.uf].filter(Boolean).join('/');
  return [[rua, e.complemento].filter(Boolean).join(', '), e.bairro, cidade].filter(Boolean).join(' - ');
}

/** Taxa, desconto, forma de pagamento e observação por produto não têm campo no contrato: vão no `note`. */
export function notaDoPedido(p: { observacao: string; pagamento: string; trocoParaCentavos: number | null; taxaCentavos: number; descontoCentavos: number; itens?: ItemConferido[] }): string {
  const reais = (c: number) => `R$ ${decimalDosCentavos(c).replace('.', ',')}`;
  const pagamento = ROTULO_PAGAMENTO[p.pagamento as FormaPagamento] ?? p.pagamento;
  return [
    p.observacao.trim(),
    `Pagamento: ${pagamento}${p.pagamento === 'DINHEIRO' && p.trocoParaCentavos ? `, troco para ${reais(p.trocoParaCentavos)}` : ''}`,
    p.taxaCentavos ? `Taxa de entrega ${reais(p.taxaCentavos)}` : '',
    p.descontoCentavos ? `Desconto ${reais(p.descontoCentavos)}` : '',
    ...(p.itens ?? []).filter((i) => i.observacao?.trim()).map((i) => `Obs. ${i.nome}: ${i.observacao!.trim()}`),
  ]
    .filter(Boolean)
    .join('; ');
}

export function pedidoParaFarmaerp(
  p: { numero: number; modalidade: string; endereco: EnderecoPedido | null; observacao: string; pagamento: string; trocoParaCentavos: number | null; taxaCentavos: number; descontoCentavos: number; clienteNome: string; clienteDocumento: string | null; clienteTelefone: string; clienteFarmaerp?: unknown; itens: ItemConferido[] },
  status: 'new' | 'cancelled',
): PedidoFarmaerp {
  const entrega = p.modalidade !== 'RETIRADA';
  const cliente = clienteFarmaerpGuardado(p.clienteFarmaerp);
  return {
    id: String(p.numero),
    status,
    fulfillment: entrega ? 'delivery' : 'pickup',
    ...(entrega && p.endereco ? { delivery_address: enderecoEmTexto(p.endereco) } : {}),
    prepaid: false,
    note: notaDoPedido(p),
    customer: {
      name: p.clienteNome,
      document: p.clienteDocumento?.replace(/\D/g, '') || null,
      phone: p.clienteTelefone.replace(/\D/g, '') || null,
      email: null,
      code: cliente?.codigo ?? null,
      found: cliente?.busca === 'ENCONTRADO' ? true : cliente?.busca === 'NAO_ENCONTRADO' ? false : null,
      ...(entrega && p.endereco ? { address: enderecoDoCliente(p.endereco) } : {}),
    },
    items: p.itens.map((i) => ({ barcode: i.codigoBarras?.trim() || null, product_code: i.codigo?.trim() || null, quantity: String(i.quantidade), unit_price: decimalDosCentavos(i.precoCentavos) })),
  };
}

// Tela ---------------------------------------------------------------------------------------

export interface ConfigFarmaerp {
  filialId: string | null;
  apiUrl: string | null;
  chamarAutomatico: boolean;
}

export interface PainelFarmaerp {
  ligada: boolean;
  /** Endereço da API do FarmaERP da plataforma (FARMAERP_API_URL): com ele, a empresa só informa o ID da filial. */
  apiUrlPadrao: string | null;
  /** CNPJ desta empresa, formatado: o FarmaERP manda o da filial em `X-Store-Cnpj` e precisa ser igual. */
  cnpj: string;
  /** Começo da chave, para reconhecer. */
  prefixo: string | null;
  chaveEm: string | null;
  config: ConfigFarmaerp;
  /** Últimas chamadas do FarmaERP (sem corpo nem chave). */
  chamadas: { rota: string; metodo: string; status: number; em: string }[];
  avisos: { entregues: number; tentando: number; desistiu: number; ultimoErro: string | null };
}

export function problemaNaConfigFarmaerp(c: ConfigFarmaerp, apiUrlPadrao: string | null = null): string | null {
  if (c.filialId && !ehUuid(c.filialId)) return 'Não achei o ID da filial: cole o texto que o FarmaERP mostra para o aviso desta filial (tem /branches/ seguido de um código).';
  const apiUrl = c.apiUrl || apiUrlPadrao;
  if (c.filialId && !apiUrl) return 'Falta o endereço da API do FarmaERP (começa com https://). Peça a quem cuida do FarmaERP.';
  if (!c.filialId && c.apiUrl) return 'Falta o ID da filial: cole o texto que o FarmaERP mostra para o aviso desta filial.';
  return null;
}

/**
 * Lê o que o FarmaERP mostra para o aviso da filial — a frase inteira, só o caminho
 * (/integrations/flow/branches/<id>/webhook), o endereço completo ou só o código — e devolve o ID da
 * filial e, se vier, o endereço da API (o que está antes de /integrations).
 */
export function lerAvisoDoFarmaerp(texto: string): { filialId: string | null; apiUrl: string | null } {
  const t = (texto ?? '').trim();
  const UUID_SOLTO = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
  const id = t.match(new RegExp(`/branches/(${UUID_SOLTO.source})`, 'i'))?.[1] ?? t.match(UUID_SOLTO)?.[0] ?? null;
  const base = t.match(/(https?:\/\/[^\s"'<>]+?)\/integrations\/flow\/branches\//i)?.[1] ?? null;
  return { filialId: id ? id.toLowerCase() : null, apiUrl: base ? base.replace(/\/+$/, '') : null };
}

/** Endereço do webhook da filial, sem barra dobrada. */
export const urlDoWebhookFarmaerp = (apiUrl: string, filialId: string) => `${apiUrl.replace(/\/+$/, '')}/integrations/flow/branches/${filialId}/webhook`;

/** Cabeçalho com o CNPJ da filial: o Flow confere com o CNPJ da empresa da chave. */
export const CABECALHO_CNPJ_FARMAERP = 'x-store-cnpj';

/**
 * Confere o CNPJ que o FarmaERP mandou com o da empresa da chave. Sem o cabeçalho, nada é conferido
 * (FarmaERP antigo); com ele, só passa o mesmo CNPJ (com ou sem máscara).
 * Devolve o código do erro do contrato, ou null.
 */
export function problemaNoCnpjFarmaerp(enviado: string | undefined, daEmpresa: string): 'INVALID_CNPJ' | 'CNPJ_MISMATCH' | null {
  if (enviado === undefined || enviado.trim() === '') return null;
  const c = normalizarCnpj(enviado.trim());
  if (!validarCnpj(c)) return 'INVALID_CNPJ';
  return c === normalizarCnpj(daEmpresa) ? null : 'CNPJ_MISMATCH';
}

// Produtos da loja (Pedidos) lidos da API do FarmaERP ------------------------------------------

/**
 * Campos de cada produto na resposta do FarmaERP → coluna com que o Flow trata o produto. Os nomes
 * das colunas casam com o resto do Flow: `codigo_barras` é reconhecido como código de barras (banidos,
 * fotos e aviso ao catálogo).
 */
export const CAMPOS_PRODUTO_FARMAERP = {
  code: 'codigo',
  barcode: 'codigo_barras',
  name: 'nome',
  price: 'preco',
  list_price: 'preco_de',
  unit: 'unidade',
  category: 'categoria',
  stock: 'estoque',
  manufacturer: 'fabricante',
  active_ingredient: 'principio_ativo',
} as const;

export const COLUNAS_PRODUTO_FARMAERP: string[] = Object.values(CAMPOS_PRODUTO_FARMAERP);

/** Com a fonte FarmaERP as colunas do catálogo são fixas: a tela não pede para escolher. */
export const COLUNAS_CATALOGO_FARMAERP: ColunasCatalogo = {
  colunaCodigo: 'codigo',
  colunaNome: 'nome',
  colunaPreco: 'preco',
  colunaPrecoDe: 'preco_de',
  colunaUnidade: 'unidade',
  colunaCategoria: 'categoria',
  colunaEstoque: 'estoque',
  colunaCodigoBarras: 'codigo_barras',
};

/** Até 100 páginas de até 1.000 produtos. Passou disso, a leitura falha e diz por quê: nunca corta a lista em silêncio. */
export const MAX_PAGINAS_PRODUTOS_FARMAERP = 100;
export const PRODUTOS_POR_PAGINA_FARMAERP = 1000;

export function urlDosProdutosFarmaerp(apiUrl: string, filialId: string, cursor: string | null): string {
  const base = `${apiUrl.replace(/\/+$/, '')}/integrations/flow/branches/${filialId}/products?limit=${PRODUTOS_POR_PAGINA_FARMAERP}`;
  return cursor ? `${base}&cursor=${encodeURIComponent(cursor)}` : base;
}

const DECIMAIS = new Set<string>(['price', 'list_price', 'stock']);

/** Número do contrato: decimal com ponto, em texto ("12.90") ou número. Outra coisa vale vazio. */
function decimalDoFarmaerp(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && /^-?\d{1,12}(\.\d{1,6})?$/.test(v.trim())) return Number(v.trim());
  return null;
}

function textoDoFarmaerp(v: unknown): string | null {
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v === 'string' && v.trim()) return v.trim().slice(0, 200);
  return null;
}

/**
 * Uma página de `GET .../products`: `{ "products": [...], "next_cursor": "..." | null }`. Cada produto
 * vira um registro com as colunas de `CAMPOS_PRODUTO_FARMAERP`; campo desconhecido fica de fora.
 * Resposta fora do formato lança erro com a frase para a tela.
 */
export function paginaDeProdutosFarmaerp(json: unknown): { registros: Registro[]; proximo: string | null } {
  const o = json as { products?: unknown; next_cursor?: unknown } | null;
  if (!o || typeof o !== 'object' || !Array.isArray(o.products)) throw new Error('A resposta do FarmaERP não tem a lista "products".');
  if (o.next_cursor !== undefined && o.next_cursor !== null && (typeof o.next_cursor !== 'string' || o.next_cursor.length > 500)) {
    throw new Error('O "next_cursor" do FarmaERP precisa ser texto ou null.');
  }
  const registros = o.products.flatMap((p): Registro[] => {
    if (!p || typeof p !== 'object') return [];
    const r: Registro = {};
    for (const [campo, coluna] of Object.entries(CAMPOS_PRODUTO_FARMAERP)) {
      const v = (p as Record<string, unknown>)[campo];
      r[coluna] = DECIMAIS.has(campo) ? decimalDoFarmaerp(v) : textoDoFarmaerp(v);
    }
    return [r];
  });
  return { registros, proximo: typeof o.next_cursor === 'string' && o.next_cursor ? o.next_cursor : null };
}

/**
 * Frase para a tela quando o FarmaERP não entrega a lista. `code` é o do corpo do erro (FA674 assinatura,
 * FA006 filial, FA005 parâmetro); 404 sem o FA006 é a rota que ainda não existe lá.
 */
export function erroDosProdutosFarmaerp(status: number, code: string | null = null): string {
  const c = code ? ` (${code})` : '';
  if (status === 401 || status === 403) return `O FarmaERP recusou a assinatura do Flow${c}: confira se a chave cadastrada lá é a atual (Entregas › Integração) e se o relógio do servidor está certo.`;
  if (status === 404 && code === 'FA006') return `O FarmaERP não conhece esta filial${c}: confira o ID da filial em Entregas › Integração.`;
  if (status === 404) return 'O FarmaERP ainda não tem a rota de produtos (GET /integrations/flow/branches/{filial}/products). Peça ao FarmaERP para ativá-la.';
  if (status === 422) return `O FarmaERP recusou o pedido da lista${c}: é erro do Flow, já registrado.`;
  if (status === 429 || status >= 500) return `O FarmaERP está ocupado ou fora do ar (${status}): tento de novo na próxima atualização.`;
  return `O FarmaERP respondeu ${status}${c} ao pedir a lista de produtos.`;
}

/**
 * O endereço configurado manda para outro lugar (3xx). O Flow não segue redirecionamento, então diz
 * para onde ia: quase sempre é o endereço do site do FarmaERP (que manda para o login) no lugar do da API.
 */
export function erroDeRedirecionamentoFarmaerp(status: number, destino: string | null, base: string): string {
  let para = '';
  try {
    if (destino) {
      const u = new URL(destino, base);
      para = ` para ${u.host}${u.pathname === '/' ? '' : u.pathname}`.slice(0, 160);
    }
  } catch {
    // Location inválido: fica sem o destino.
  }
  const login = /login|signin|entrar/i.test(destino ?? '');
  return `O endereço da API do FarmaERP redireciona${para} (${status})${login ? ', a tela de login do site' : ''}: confira se é o endereço da API, e não o do site, em Entregas › Integração ou em FARMAERP_API_URL no servidor.`;
}

/** Aba das lojas para quem vem sem categoria, quando os outros têm. */
export const CATEGORIA_GERAL_FARMAERP = 'Outros';

/** Sem categoria vai para a aba geral; se nenhum tem, fica como veio (a loja não mostra abas). */
export function comCategoriaGeral(registros: Registro[]): Registro[] {
  if (!registros.some((x) => x.categoria)) return registros;
  return registros.map((x) => (x.categoria ? x : { ...x, categoria: CATEGORIA_GERAL_FARMAERP }));
}

// Versão 2: andamento da venda e taxa de entrega (FarmaERP → Flow) ---------------------------

export const STATUS_ANDAMENTO_FARMAERP = ['accepted', 'finished'] as const;
export type StatusAndamentoFarmaerp = (typeof STATUS_ANDAMENTO_FARMAERP)[number];

/** `{ status: accepted | finished, at: ISO }`: código do erro ou null. */
export function problemaNoAndamentoFarmaerp(c: unknown): string | null {
  const o = c as { status?: unknown; at?: unknown } | null;
  if (!o || typeof o !== 'object') return 'INVALID_BODY';
  if (!STATUS_ANDAMENTO_FARMAERP.includes(o.status as StatusAndamentoFarmaerp)) return 'INVALID_STATUS';
  if (typeof o.at !== 'string' || o.at.length > 40 || Number.isNaN(new Date(o.at).getTime())) return 'INVALID_AT';
  return null;
}

/** Modo da venda no FarmaERP → forma de entrega dos Pedidos do Flow. */
export const MODALIDADE_DO_MODO_FARMAERP: Record<'normal' | 'express' | 'scheduled', ModalidadeEntrega> = { normal: 'ENTREGA', express: 'EXPRESSA', scheduled: 'AGENDADA' };

export interface PedidoTaxaFarmaerp {
  total: string;
  payment_type: 'cash' | 'term';
  mode: 'normal' | 'express' | 'scheduled';
  address: string;
  scheduled_for?: string | null;
}

/** `POST /erp/v1/delivery-fee`: código do erro ou null. */
export function problemaNaTaxaFarmaerp(c: unknown): string | null {
  const o = c as Partial<PedidoTaxaFarmaerp> | null;
  if (!o || typeof o !== 'object') return 'INVALID_BODY';
  if (!decimalValido(o.total)) return 'INVALID_TOTAL';
  if (o.payment_type !== 'cash' && o.payment_type !== 'term') return 'INVALID_PAYMENT_TYPE';
  if (!o.mode || !(o.mode in MODALIDADE_DO_MODO_FARMAERP)) return 'INVALID_MODE';
  const endereco = textoOuVazio(o.address);
  if (endereco.length < 5 || endereco.length > 300) return 'INVALID_ADDRESS';
  if (o.scheduled_for != null && (typeof o.scheduled_for !== 'string' || o.scheduled_for.length > 40 || Number.isNaN(new Date(o.scheduled_for).getTime()))) return 'INVALID_SCHEDULED_FOR';
  if (o.mode === 'scheduled' && !o.scheduled_for) return 'INVALID_SCHEDULED_FOR';
  return null;
}

// Andamento do pedido (FarmaERP → Flow) -------------------------------------------------------

/**
 * Pedido tratado no caixa do FarmaERP: criado depois de a filial mandar o primeiro andamento
 * (`desde` = primeira chamada válida de `POST /orders/{id}/status`, sempre depois da primeira busca)
 * e já aceito no Flow, que é quando ele desce. Antes de aceitar, a loja recebe, altera e aceita no Flow.
 * Recusado pelo FarmaERP não tem orçamento no caixa: segue com a loja.
 */
export function pedidoNoCaixaFarmaerp(desde: Date | string | null, p: { criadoEm: Date | string; erpResultado: string | null; aceitoEm: Date | string | null }): boolean {
  return pedidoDesceuFarmaerp(desde, p);
}

/**
 * Criado depois de `desde` e aceito no Flow (ou já confirmado pelo FarmaERP, como os que desciam antes
 * de aceitar), sem recusa. Com `desde` = primeira busca, diz que a loja não propõe mais alteração.
 */
export function pedidoDesceuFarmaerp(desde: Date | string | null, p: { criadoEm: Date | string; erpResultado: string | null; aceitoEm: Date | string | null }): boolean {
  if (!desde || (!p.aceitoEm && !p.erpResultado) || p.erpResultado === 'rejected') return false;
  return new Date(p.criadoEm).getTime() >= new Date(desde).getTime();
}

export const MENSAGEM_ALTERACAO_DEPOIS_DE_DESCER = 'Este pedido já foi aceito e enviado ao FarmaERP: a alteração é feita lá.';

export const MENSAGEM_PEDIDO_NO_CAIXA = 'Este pedido já foi aceito e desceu para o caixa do FarmaERP: daqui em diante, troca e cancelamento são feitos lá, e o cliente acompanha o andamento pelo link.';
export const MENSAGEM_ENTREGA_NO_CAIXA = 'Este pedido é tratado no caixa do FarmaERP: a entrega sai de lá e aparece em Pedidos do ERP.';
export const AUTOR_CAIXA_FARMAERP = 'Caixa do FarmaERP';

export const STATUS_PEDIDO_FARMAERP = ['accepted', 'ready', 'completed', 'cancelled'] as const;
export type StatusPedidoFarmaerp = (typeof STATUS_PEDIDO_FARMAERP)[number];

export const SITUACAO_DO_STATUS_PEDIDO: Record<StatusPedidoFarmaerp, SituacaoPedido> = { accepted: 'EM_SEPARACAO', ready: 'PRONTO', completed: 'CONCLUIDO', cancelled: 'CANCELADO' };

const ORDEM_SITUACAO: Record<SituacaoPedido, number> = { NOVO: 0, EM_SEPARACAO: 1, PRONTO: 2, CONCLUIDO: 3, CANCELADO: 3 };

/**
 * O caixa pode pular etapas (vendeu no balcão direto do recebido). Situação igual ou anterior e
 * pedido já terminado (o cliente cancelou ou confirmou) não mudam nada: o aviso atrasado é aceito e ignorado.
 */
export function situacaoMudaPeloCaixa(de: SituacaoPedido, para: SituacaoPedido): boolean {
  if (situacaoFinal(de)) return false;
  if (para === 'CANCELADO') return true;
  return ORDEM_SITUACAO[para] > ORDEM_SITUACAO[de];
}

export interface ItemPedidoCaixa {
  codigo: string;
  codigoBarras: string | null;
  nome: string;
  quantidade: number;
  precoCentavos: number;
  unidade: string | null;
}

export interface AndamentoPedidoFarmaerp {
  status: StatusPedidoFarmaerp;
  em: Date;
  motivo: string | null;
  itens: ItemPedidoCaixa[] | null;
  taxaCentavos: number | null;
  descontoCentavos: number | null;
}

const textoAte = (v: unknown, max: number): string | null | undefined => {
  if (v == null) return null;
  if (typeof v !== 'string' || v.trim().length > max) return undefined;
  return v.trim() || null;
};

/** `POST /erp/v1/orders/{id}/status`: o andamento conferido ou o código do erro. `at` no futuro vale agora. */
export function lerAndamentoDoPedidoFarmaerp(c: unknown, agora: Date): AndamentoPedidoFarmaerp | { erro: string } {
  const o = c as { status?: unknown; at?: unknown; reason?: unknown; items?: unknown; delivery_fee?: unknown; discount?: unknown } | null;
  if (!o || typeof o !== 'object' || Array.isArray(o)) return { erro: 'INVALID_BODY' };
  if (!STATUS_PEDIDO_FARMAERP.includes(o.status as StatusPedidoFarmaerp)) return { erro: 'INVALID_STATUS' };
  if (typeof o.at !== 'string' || o.at.length > 40 || Number.isNaN(new Date(o.at).getTime())) return { erro: 'INVALID_AT' };
  const motivo = textoAte(o.reason, LIMITE_MOTIVO_CANCELAMENTO);
  if (motivo === undefined) return { erro: 'INVALID_REASON' };
  let itens: ItemPedidoCaixa[] | null = null;
  if (o.items != null) {
    if (!Array.isArray(o.items) || o.items.length === 0 || o.items.length > MAX_ITENS_CARRINHO) return { erro: 'INVALID_ITEMS' };
    itens = [];
    for (const bruto of o.items) {
      const i = bruto as { product_code?: unknown; barcode?: unknown; name?: unknown; quantity?: unknown; unit_price?: unknown; unit?: unknown } | null;
      if (!i || typeof i !== 'object') return { erro: 'INVALID_ITEMS' };
      const codigo = textoAte(i.product_code, 60);
      const barras = textoAte(i.barcode, 60);
      const nome = textoAte(i.name, 120);
      const unidade = textoAte(i.unit, 10);
      if (codigo === undefined || barras === undefined || unidade === undefined || !nome || !(codigo || barras)) return { erro: 'INVALID_ITEMS' };
      const quantidade = typeof i.quantity === 'string' && /^\d{1,3}(\.0+)?$/.test(i.quantity.trim()) ? Number(i.quantity) : i.quantity;
      const preco = typeof i.unit_price === 'number' ? centavosDoDecimal(String(i.unit_price)) : centavosDoDecimal(i.unit_price);
      if (!quantidadeValida(quantidade) || preco === null) return { erro: 'INVALID_ITEMS' };
      itens.push({ codigo: (codigo || barras)!, codigoBarras: barras, nome, quantidade: quantidade as number, precoCentavos: preco, unidade });
    }
    if (new Set(itens.map((i) => i.codigo)).size !== itens.length) return { erro: 'INVALID_ITEMS' };
  }
  const dinheiro = (v: unknown): number | null | undefined => (v == null ? null : typeof v === 'number' ? (centavosDoDecimal(String(v)) ?? undefined) : (centavosDoDecimal(v) ?? undefined));
  const taxa = dinheiro(o.delivery_fee);
  if (taxa === undefined) return { erro: 'INVALID_FEE' };
  const desconto = dinheiro(o.discount);
  if (desconto === undefined) return { erro: 'INVALID_DISCOUNT' };
  const em = new Date(o.at);
  return { status: o.status as StatusPedidoFarmaerp, em: em.getTime() > agora.getTime() ? agora : em, motivo, itens, taxaCentavos: taxa, descontoCentavos: desconto };
}

/** Itens trocados no caixa no formato do pedido; a observação do cliente e a resposta ficam no produto que continua. */
export function itensDoCaixa(novos: ItemPedidoCaixa[], antigos: ItemConferido[]): ItemConferido[] {
  return novos.map((n) => {
    const a = antigos.find((x) => x.codigo === n.codigo || (!!n.codigoBarras && x.codigoBarras === n.codigoBarras));
    const unidade = n.unidade ?? a?.unidade;
    const barras = n.codigoBarras ?? a?.codigoBarras;
    return {
      codigo: a?.codigo ?? n.codigo,
      nome: n.nome,
      quantidade: n.quantidade,
      precoCentavos: n.precoCentavos,
      ...(unidade ? { unidade } : {}),
      ...(barras ? { codigoBarras: barras } : {}),
      ...(a?.observacao ? { observacao: a.observacao } : {}),
      ...(a?.resposta ? { resposta: a.resposta } : {}),
    };
  });
}

/** O que mudou nos produtos e valores, em frases curtas para o histórico. */
export function mudancasDoCaixa(antes: { itens: ItemConferido[]; taxaCentavos: number; descontoCentavos: number }, depois: { itens: ItemConferido[]; taxaCentavos: number; descontoCentavos: number }): string[] {
  const r: string[] = [];
  for (const a of antes.itens) {
    const d = depois.itens.find((x) => x.codigo === a.codigo);
    if (!d) r.push(`tirou ${a.nome}`);
    else {
      if (d.quantidade !== a.quantidade) r.push(`${d.nome}: ${a.quantidade} → ${d.quantidade}`);
      if (d.precoCentavos !== a.precoCentavos) r.push(`preço de ${d.nome}: ${formatarCentavos(a.precoCentavos)} → ${formatarCentavos(d.precoCentavos)}`);
    }
  }
  for (const d of depois.itens) if (!antes.itens.some((a) => a.codigo === d.codigo)) r.push(`incluiu ${d.nome} (${d.quantidade})`);
  if (antes.taxaCentavos !== depois.taxaCentavos) r.push(`taxa de entrega: ${formatarCentavos(antes.taxaCentavos)} → ${formatarCentavos(depois.taxaCentavos)}`);
  if (antes.descontoCentavos !== depois.descontoCentavos) r.push(`desconto: ${formatarCentavos(antes.descontoCentavos)} → ${formatarCentavos(depois.descontoCentavos)}`);
  return r;
}

/**
 * Colunas da conexão "API do FarmaERP" (Conexões de dados). `codigo` é o código de barras principal
 * (o `barcode` do FarmaERP), porque é ele que chave da etiqueta, busca, banidos, posts, telas e o
 * catálogo usam; o código interno fica em `codigo_interno` e só entra em `codigo` quando o produto
 * não tem código de barras. Os Pedidos não passam por aqui: lá o código continua o interno, que volta
 * ao caixa do FarmaERP.
 */
export const COLUNAS_CONEXAO_FARMAERP: { nome: string; tipo: string }[] = [
  { nome: 'codigo', tipo: 'TEXT' },
  { nome: 'codigo_barras', tipo: 'TEXT' },
  { nome: 'codigo_interno', tipo: 'TEXT' },
  ...Object.entries(CAMPOS_PRODUTO_FARMAERP)
    .filter(([, coluna]) => coluna !== 'codigo' && coluna !== 'codigo_barras')
    .map(([campo, coluna]) => ({ nome: coluna, tipo: DECIMAIS.has(campo) ? 'NUMERIC' : 'TEXT' })),
];

/** Mesmo nome de antes: as colunas da conexão, com o tipo fixo (preços e estoque são números mesmo sem produto). */
export const COLUNAS_RESULTADO_FARMAERP = COLUNAS_CONEXAO_FARMAERP;

/** Produtos do FarmaERP como tabela de planilha, nas colunas de `COLUNAS_CONEXAO_FARMAERP`. */
export function tabelaDosProdutosFarmaerp(registros: Registro[]): { colunas: string[]; linhas: (string | number | null)[][] } {
  const valor = (v: unknown) => (typeof v === 'number' || typeof v === 'string' ? v : null);
  return {
    colunas: COLUNAS_CONEXAO_FARMAERP.map((c) => c.nome),
    linhas: registros.map((r) =>
      COLUNAS_CONEXAO_FARMAERP.map(({ nome }) => {
        if (nome === 'codigo') return valor(r.codigo_barras) ?? valor(r.codigo);
        if (nome === 'codigo_interno') return valor(r.codigo);
        return valor(r[nome]);
      }),
    ),
  };
}

// Filtro da consulta do FarmaERP -------------------------------------------------------------

/**
 * A API do FarmaERP manda a filial inteira; a consulta escolhe a parte que interessa (telas de
 * ofertas, por exemplo). Tudo opcional: sem filtro, vêm todos.
 */
export interface FiltroProdutosFarmaerp {
  /** Só quem tem "preço de" maior que o preço. */
  promocao?: boolean;
  /** Só estoque maior que zero. */
  comEstoque?: boolean;
  /** Só estas categorias (sem diferença de maiúsculas). */
  categorias?: string[];
  /** Só estes produtos (código ou código de barras), nesta ordem. */
  codigos?: string[];
}

export const MAX_CODIGOS_FILTRO_FARMAERP = 500;
export const MAX_CATEGORIAS_FILTRO_FARMAERP = 50;

const codigoDoFiltro = (v: unknown) => {
  const t = String(v ?? '').replace(/[\s-]/g, '').toUpperCase();
  return /^\d+$/.test(t) ? t.replace(/^0+(?=\d)/, '') : t;
};

/** Filtro conferido e enxuto (null = sem filtro), ou a frase do problema. */
export function filtroLimpoFarmaerp(f: unknown): { filtro: FiltroProdutosFarmaerp | null } | { erro: string } {
  if (f === null || f === undefined) return { filtro: null };
  if (typeof f !== 'object' || Array.isArray(f)) return { erro: 'Filtro do FarmaERP inválido.' };
  const o = f as Record<string, unknown>;
  const lista = (v: unknown, max: number, nome: string): string[] | string => {
    if (v === undefined || v === null) return [];
    if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) return `${nome} precisam ser uma lista de textos.`;
    const limpos = [...new Set((v as string[]).map((x) => x.trim()).filter(Boolean))];
    if (limpos.length > max) return `No máximo ${max} ${nome.toLowerCase()} no filtro.`;
    if (limpos.some((x) => x.length > 120)) return `${nome} com até 120 caracteres.`;
    return limpos;
  };
  const categorias = lista(o.categorias, MAX_CATEGORIAS_FILTRO_FARMAERP, 'Categorias');
  if (typeof categorias === 'string') return { erro: categorias };
  const codigos = lista(o.codigos, MAX_CODIGOS_FILTRO_FARMAERP, 'Códigos');
  if (typeof codigos === 'string') return { erro: codigos };
  const filtro: FiltroProdutosFarmaerp = {};
  if (o.promocao === true) filtro.promocao = true;
  if (o.comEstoque === true) filtro.comEstoque = true;
  if (categorias.length) filtro.categorias = categorias;
  if (codigos.length) filtro.codigos = codigos;
  return { filtro: Object.keys(filtro).length ? filtro : null };
}

/** Aplica o filtro da consulta. Com códigos, a ordem é a da lista (a tela mostra nessa ordem). */
export function aplicarFiltroFarmaerp(registros: Registro[], filtro: FiltroProdutosFarmaerp | null | undefined): Registro[] {
  if (!filtro) return registros;
  const num = (v: unknown) => (typeof v === 'number' ? v : null);
  const categorias = filtro.categorias?.length ? new Set(filtro.categorias.map((c) => c.toLowerCase())) : null;
  let r = registros.filter((x) => {
    if (filtro.promocao && !((num(x.preco_de) ?? 0) > (num(x.preco) ?? Infinity))) return false;
    if (filtro.comEstoque && !((num(x.estoque) ?? 0) > 0)) return false;
    if (categorias && !categorias.has(String(x.categoria ?? '').toLowerCase())) return false;
    return true;
  });
  if (filtro.codigos?.length) {
    const ordem = new Map(filtro.codigos.map((c, i) => [codigoDoFiltro(c), i]));
    const posicao = (x: Registro) => ordem.get(codigoDoFiltro(x.codigo)) ?? ordem.get(codigoDoFiltro(x.codigo_barras));
    r = r
      .map((x) => ({ x, i: x.codigo || x.codigo_barras ? posicao(x) : undefined }))
      .filter((p): p is { x: Registro; i: number } => p.i !== undefined)
      .sort((a, b) => a.i - b.i)
      .map((p) => p.x);
  }
  return r;
}
