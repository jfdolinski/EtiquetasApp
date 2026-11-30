import { ROTULO_PAGAMENTO, type EnderecoPedido, type FormaPagamento, type ItemConferido } from './pedidos';
import { normalizarCnpj, validarCnpj } from './cnpj';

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

export interface EntregaFarmaerp {
  id: string;
  sale: { code: string; sold_at: string; total: string; items: ItemVendaFarmaerp[] };
  recipient?: { name?: string | null; phone?: string | null } | null;
  address: string;
  note?: string | null;
  paid: boolean;
  amount_to_collect: string;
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
  };
}

/** Observação que vai para a chamada (o entregador vê): o recado e, se houver, o valor a cobrar. */
export function observacaoDaEntrega(e: EntregaFarmaerp): string {
  const cobrar = centavosDoDecimal(e.amount_to_collect) ?? 0;
  const partes = [textoOuVazio(e.note), !e.paid && cobrar > 0 ? `Cobrar na entrega: R$ ${decimalDosCentavos(cobrar).replace('.', ',')}` : ''];
  return partes.filter(Boolean).join(' · ').slice(0, 300);
}

export const rotuloDaVenda = (venda: string) => `FarmaERP · venda ${venda}`;

// Situação para o webhook --------------------------------------------------------------------

export type StatusEntregaFarmaerp = 'accepted' | 'out_for_delivery' | 'delivered' | 'failed' | 'cancelled';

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
  };
}

/** null = nada a avisar (esperando entregador ou chamada cancelada que volta a ser chamada). */
export function statusParaFarmaerp(e: EstadoEntregaFarmaerp): StatusEntregaFarmaerp | null {
  if (e.cancelada) return 'cancelled';
  const c = e.chamada;
  if (!c || c.situacao === 'CANCELADA' || c.situacao === 'ABERTA') return null;
  if (c.entregue) return 'delivered';
  if (c.devolvida) return 'failed';
  if (c.situacao === 'CONCLUIDA') return 'failed';
  if (c.coletada) return 'out_for_delivery';
  return c.comEntregador ? 'accepted' : null;
}

export const STATUS_FINAIS_FARMAERP: StatusEntregaFarmaerp[] = ['delivered', 'failed', 'cancelled'];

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
 * Pendente para o FarmaERP: novo nunca confirmado; ou cancelado no Flow sem confirmação do
 * cancelamento, quando o FarmaERP chegou a criar o orçamento (ou nunca respondeu).
 */
export function pedidoPendenteFarmaerp(cancelado: boolean, ack: AckPedido): 'new' | 'cancelled' | null {
  if (!cancelado) return ack.status === null ? 'new' : null;
  if (ack.status === 'cancelled') return null;
  if (ack.status === null) return 'cancelled';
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
  customer: { name: string; document: string | null; phone: string | null; email: string | null };
  items: { barcode: string | null; product_code: string | null; quantity: string; unit_price: string }[];
}

export function enderecoEmTexto(e: EnderecoPedido): string {
  const rua = [e.rua, e.semNumero ? 's/n' : e.numero].filter(Boolean).join(', ');
  const cidade = [e.cidade, e.uf].filter(Boolean).join('/');
  return [[rua, e.complemento].filter(Boolean).join(', '), e.bairro, cidade].filter(Boolean).join(' - ');
}

/** Taxa, desconto e forma de pagamento não têm campo no contrato: vão no `note`. */
export function notaDoPedido(p: { observacao: string; pagamento: string; trocoParaCentavos: number | null; taxaCentavos: number; descontoCentavos: number }): string {
  const reais = (c: number) => `R$ ${decimalDosCentavos(c).replace('.', ',')}`;
  const pagamento = ROTULO_PAGAMENTO[p.pagamento as FormaPagamento] ?? p.pagamento;
  return [
    p.observacao.trim(),
    `Pagamento: ${pagamento}${p.pagamento === 'DINHEIRO' && p.trocoParaCentavos ? `, troco para ${reais(p.trocoParaCentavos)}` : ''}`,
    p.taxaCentavos ? `Taxa de entrega ${reais(p.taxaCentavos)}` : '',
    p.descontoCentavos ? `Desconto ${reais(p.descontoCentavos)}` : '',
  ]
    .filter(Boolean)
    .join('; ');
}

export function pedidoParaFarmaerp(
  p: { numero: number; modalidade: string; endereco: EnderecoPedido | null; observacao: string; pagamento: string; trocoParaCentavos: number | null; taxaCentavos: number; descontoCentavos: number; clienteNome: string; clienteDocumento: string | null; clienteTelefone: string; itens: ItemConferido[] },
  status: 'new' | 'cancelled',
): PedidoFarmaerp {
  const entrega = p.modalidade !== 'RETIRADA';
  return {
    id: String(p.numero),
    status,
    fulfillment: entrega ? 'delivery' : 'pickup',
    ...(entrega && p.endereco ? { delivery_address: enderecoEmTexto(p.endereco) } : {}),
    prepaid: false,
    note: notaDoPedido(p),
    customer: { name: p.clienteNome, document: p.clienteDocumento?.replace(/\D/g, '') || null, phone: p.clienteTelefone.replace(/\D/g, '') || null, email: null },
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
