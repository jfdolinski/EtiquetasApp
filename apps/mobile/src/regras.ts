/** Regras puras do aplicativo, sem nada de React Native: rodam nos testes com Node. */

export interface DadosVinculo {
  servidor: string;
  codigo: string;
}

/** Só HTTPS: o token do aparelho não viaja aberto. HTTP apenas no ambiente de desenvolvimento. */
export function servidorValido(endereco: string, aceitarHttp = false): string | null {
  let u: URL;
  try {
    u = new URL(endereco.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && !(aceitarHttp && u.protocol === 'http:')) return null;
  if (u.username || u.password) return null;
  return u.origin;
}

export function codigoValido(codigo: string): string | null {
  const limpo = codigo.replace(/[\s-]/g, '').toUpperCase();
  return /^[A-Z0-9]{10}$/.test(limpo) ? limpo : null;
}

/** Lê etiquetas://vincular?servidor=...&codigo=... do QR code. Qualquer outra coisa é null. */
export function lerQrDeVinculo(texto: string, aceitarHttp = false): DadosVinculo | null {
  const m = /^etiquetas:\/\/vincular\?(.+)$/.exec(texto.trim());
  if (!m) return null;
  const p = new URLSearchParams(m[1]);
  const servidor = servidorValido(p.get('servidor') ?? '', aceitarHttp);
  const codigo = codigoValido(p.get('codigo') ?? '');
  return servidor && codigo ? { servidor, codigo } : null;
}

/** "1.2.10" é mais nova que "1.2.9"; formato estranho nunca é mais nova. */
export function versaoMaisNova(candidata: string, atual: string): boolean {
  const partes = (v: string) => v.trim().split('.').map(Number);
  const a = partes(candidata);
  const b = partes(atual);
  if ([...a, ...b].some((n) => !Number.isInteger(n) || n < 0)) return false;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return false;
}

export function tempoDesde(iso: string | null, agora = Date.now()): string {
  if (!iso) return 'nunca';
  const min = Math.floor((agora - new Date(iso).getTime()) / 60_000);
  if (min < 1) return 'agora há pouco';
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.floor(h / 24);
  return d === 1 ? 'há 1 dia' : `há ${d} dias`;
}

export function quantidadeValida(texto: string): number | null {
  if (!/^\d{1,5}$/.test(texto.trim())) return null;
  const n = Number(texto);
  return n >= 1 ? n : null;
}

interface ItemSimples {
  id: string;
  modeloId: string;
  impressoraId: string | null;
  status: string;
}

/** Só os pendentes, agrupados por modelo, na ordem em que os modelos aparecem. */
export function pendentesPorModelo<T extends ItemSimples>(itens: readonly T[], nomes: readonly { id: string; nome: string }[]) {
  const grupos = new Map<string, { modeloId: string; nome: string; itens: T[] }>();
  for (const item of itens) {
    if (item.status !== 'PENDENTE') continue;
    let g = grupos.get(item.modeloId);
    if (!g) {
      g = { modeloId: item.modeloId, nome: nomes.find((m) => m.id === item.modeloId)?.nome ?? 'Modelo', itens: [] };
      grupos.set(item.modeloId, g);
    }
    g.itens.push(item);
  }
  return [...grupos.values()];
}

/** Notificações que apareceram desde a última olhada (ou repetiram). A primeira carga não avisa. */
export function avisosNovos<T extends { id: string; vezes: number; resolvidaEm: string | null }>(atuais: readonly T[], vistos: ReadonlySet<string> | null): T[] {
  if (vistos === null) return [];
  return atuais.filter((n) => !n.resolvidaEm && !vistos.has(`${n.id}:${n.vezes}`));
}

export function chavesDosAvisos(atuais: readonly { id: string; vezes: number }[]): Set<string> {
  return new Set(atuais.map((n) => `${n.id}:${n.vezes}`));
}

export type Registro = Record<string, unknown>;

export interface LinhaAvulsa {
  id: string;
  registro: Registro;
  quantidade: number;
}

export interface ImpressoraApp {
  id: string;
  nome: string;
  linguagem: string;
}

export function textoCelula(v: unknown): string {
  if (v === null || v === undefined) return '';
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

const HORARIO = String.raw`(?:[T ]\d{1,2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?(?: ?(?:Z|[+-]\d{2}(?::?\d{2})?))?)?`;
const ANO_PRIMEIRO = new RegExp(String.raw`^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})${HORARIO}$`);
const DIA_PRIMEIRO = new RegExp(String.raw`^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})${HORARIO}$`);
const ANO_CURTO = new RegExp(String.raw`^(\d{1,2})/(\d{1,2})/(\d{2})${HORARIO}$`);

/** O que parece data vira DD/MM/AAAA, sem converter fuso; número nunca é data. Mesma regra do site (shared/etiquetas/valores.ts). */
export function textoNaTela(v: unknown): string {
  if (typeof v !== 'string') return textoCelula(v);
  const t = v.trim();
  let a: number, m: number, d: number;
  let g = t.match(ANO_PRIMEIRO);
  if (g) [a, m, d] = [Number(g[1]), Number(g[2]), Number(g[3])];
  else if ((g = t.match(DIA_PRIMEIRO))) [d, m, a] = [Number(g[1]), Number(g[2]), Number(g[3])];
  else if ((g = t.match(ANO_CURTO))) [d, m, a] = [Number(g[1]), Number(g[2]), 2000 + Number(g[3])];
  else return v;
  if (a < 1900 || a > 2199) return v;
  const data = new Date(Date.UTC(a, m - 1, d));
  if (data.getUTCMonth() !== m - 1 || data.getUTCDate() !== d) return v;
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${a}`;
}

/** Aceita o link do QR da tela ou o código digitado, com ou sem o traço. Mesma regra do site (shared/telas.ts). */
export function codigoDaTela(texto: string): string | null {
  const m = /[#?&]codigo=([A-Za-z0-9-]+)/.exec(texto);
  const bruto = (m ? m[1] : texto).replace(/[\s-]/g, '').toUpperCase();
  return /^[A-Z0-9]{8}$/.test(bruto) ? bruto : null;
}

export const codigoDaTelaParaLer = (codigo: string) => `${codigo.slice(0, 4)}-${codigo.slice(4)}`;

export const LINHAS_POR_PRODUTO_MAXIMO = 30;

/** O que ficou gravado no celular: número de 1 a 30; qualquer outra coisa vale como "todas" (null). */
export function lerLinhasPorProduto(texto: string | null): number | null {
  if (!texto || !/^\d{1,2}$/.test(texto)) return null;
  const n = Number(texto);
  return n >= 1 && n <= LINHAS_POR_PRODUTO_MAXIMO ? n : null;
}

/** Botões − e +: de "todas" o − começa em 5; passar do máximo volta a "todas". */
export function proximasLinhasPorProduto(atual: number | null, passo: 1 | -1): number | null {
  if (atual === null) return passo === -1 ? 5 : null;
  const n = atual + passo;
  return n < 1 ? 1 : n > LINHAS_POR_PRODUTO_MAXIMO ? null : n;
}

/** Todas as colunas: primeiro as do modelo, na ordem dele, depois as que só os registros trazem. */
export function colunasVisiveis(doModelo: readonly string[], registros: readonly Registro[]): string[] {
  return [...new Set([...doModelo, ...registros.flatMap((r) => Object.keys(r))])];
}

/** O mesmo intervalo do site: trocar de guia ou voltar ao app não vira exibição nova para o anunciante. */
export const INTERVALO_EXIBICAO_MS = 10 * 60_000;

export function contaExibicao(ultima: number | undefined, agora: number): boolean {
  return ultima === undefined || agora - ultima >= INTERVALO_EXIBICAO_MS;
}

/** O servidor já recusa outros endereços; aqui é a segunda trava antes de abrir fora do app. */
export function linkDeBannerValido(link: string | null): link is string {
  return !!link && /^https?:\/\/\S+$/i.test(link);
}

/** Em qual {param.*} vai o valor buscado; os outros seguem nulos. Mesma regra do site (shared/avulsa.ts). */
export function parametrosDaBusca(parametros: readonly string[], valor: string): Record<string, string | null> {
  const alvo = parametros.find((p) => p === 'busca') ?? parametros.find((p) => /ean|gtin|barra|codbar/i.test(p)) ?? parametros.find((p) => /cod/i.test(p)) ?? parametros[0];
  return Object.fromEntries(parametros.map((p) => [p, p === alvo ? valor : null]));
}

function mesmoCodigo(a: unknown, b: unknown): boolean {
  const norm = (v: unknown) => {
    const t = textoCelula(v).trim().toLowerCase();
    return /^\d+$/.test(t) ? t.replace(/^0+(?=\d)/, '') : t;
  };
  return norm(a) !== '' && norm(a) === norm(b);
}

const simplificar = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Código igual ganha de parecido, e nome vale pelas palavras. O que não tem relação com o termo
 * não é resultado: vazio significa "produto não encontrado". Um registro só é aceito mesmo sem o
 * termo: a consulta pode ter achado por uma coluna que não devolve. Mesma regra do site (shared/avulsa.ts).
 */
export function registrosDoCodigo<T extends Registro>(registros: readonly T[], valor: string): T[] {
  const iguais = registros.filter((r) => Object.values(r).some((v) => mesmoCodigo(v, valor)));
  if (iguais.length) return iguais;
  const palavras = simplificar(valor.trim()).split(/\s+/).filter(Boolean);
  const comPalavras = registros.filter((r) => {
    const texto = Object.values(r).map((v) => simplificar(textoCelula(v))).join(' ');
    return palavras.length > 0 && palavras.every((p) => texto.includes(p));
  });
  if (comPalavras.length) return comPalavras;
  return registros.length === 1 ? [...registros] : [];
}

/** Linha em branco para digitar o produto não encontrado: o que foi buscado já entra na coluna do código. */
export function registroParaDigitar(campos: readonly string[], termo: string): Registro {
  const colunas = campos.length ? campos : ['codigo', 'descricao'];
  const doCodigo = colunas.find((c) => /ean|gtin|barra|codbar/i.test(c)) ?? colunas.find((c) => /^cod|codigo|código|sku|^id$/i.test(c)) ?? colunas[0];
  return Object.fromEntries(colunas.map((c) => [c, c === doCodigo ? termo : '']));
}

/** O mesmo produto lido de novo soma uma etiqueta em vez de repetir a linha. */
export function adicionarProduto(linhas: readonly LinhaAvulsa[], registro: Registro, novoId: () => string): { linhas: LinhaAvulsa[]; repetida: LinhaAvulsa | null } {
  const igual = linhas.find((l) => JSON.stringify(l.registro) === JSON.stringify(registro));
  if (igual) return { linhas: linhas.map((l) => (l === igual ? { ...l, quantidade: l.quantidade + 1 } : l)), repetida: igual };
  return { linhas: [{ id: novoId(), registro, quantidade: 1 }, ...linhas], repetida: null };
}

/** Com parâmetro, a consulta filtra; sem, o servidor lê as linhas e procura o termo nelas. */
export function corpoDaBusca(modeloId: string, parametros: readonly string[], termo: string) {
  return parametros.length ? { modeloId, parametros: parametrosDaBusca(parametros, termo) } : { modeloId, parametros: {}, termo };
}

/** A escolhida à mão, se ainda existir; senão a padrão do modelo; senão, havendo só uma, ela. */
export function impressoraDoModelo(escolhida: string | null, padrao: string | null, disponiveis: readonly Pick<ImpressoraApp, 'id'>[]): string | null {
  for (const id of [escolhida, padrao]) if (id && disponiveis.some((i) => i.id === id)) return id;
  return disponiveis.length === 1 ? disponiveis[0].id : null;
}

// Pedidos: cópias de packages/shared/src/pedidos.ts e pedidos-painel.ts (o app só importa tipos de lá).

export type SituacaoPedidoApp = 'NOVO' | 'EM_SEPARACAO' | 'PRONTO' | 'CONCLUIDO' | 'CANCELADO';

/** Cópia de packages/shared/src/farmaerp.ts: pedido tratado no caixa do FarmaERP. */
export const MENSAGEM_PEDIDO_NO_CAIXA = 'Este pedido já foi aceito e desceu para o caixa do FarmaERP: daqui em diante, troca e cancelamento são feitos lá, e o cliente acompanha o andamento pelo link.';
export type ModalidadeApp = 'ENTREGA' | 'AGENDADA' | 'EXPRESSA' | 'RETIRADA';

export const TITULO_MODALIDADE: Record<ModalidadeApp, string> = { ENTREGA: 'Entrega', AGENDADA: 'Entrega agendada', EXPRESSA: 'Entrega expressa', RETIRADA: 'Retirar no local' };
export const TITULO_PAGAMENTO: Record<'PIX' | 'CARTAO' | 'DINHEIRO', string> = { PIX: 'Pix', CARTAO: 'Cartão na entrega', DINHEIRO: 'Dinheiro' };

export function formatarCentavos(c: number): string {
  const negativo = c < 0;
  const abs = Math.abs(Math.round(c));
  const inteiro = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${negativo ? '-' : ''}R$ ${inteiro},${String(abs % 100).padStart(2, '0')}`;
}

export const formatarCelular = (d: string) => (d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d);

export function rotuloSituacaoPedido(s: SituacaoPedidoApp, modalidade: ModalidadeApp): string {
  switch (s) {
    case 'NOVO':
      return 'Recebido';
    case 'EM_SEPARACAO':
      return 'Aceito';
    case 'PRONTO':
      return modalidade === 'RETIRADA' ? 'Pronto para retirar' : 'Saiu para entrega';
    case 'CONCLUIDO':
      return 'Concluído';
    default:
      return 'Cancelado';
  }
}

export type FaseApp = 'A_SEPARAR' | 'SEPARANDO' | 'AGUARDANDO_CLIENTE' | 'PRONTO' | 'SAIU';
const TITULO_FASE: Record<FaseApp, string> = { A_SEPARAR: 'A separar', SEPARANDO: 'Em separação', AGUARDANDO_CLIENTE: 'Aguardando o cliente', PRONTO: 'Pronto', SAIU: '' };

/** O mesmo nome que o painel do site mostra. Servidor antigo não manda a fase: vale a situação. */
export function rotuloAndamento(fase: FaseApp | null | undefined, s: SituacaoPedidoApp, modalidade: ModalidadeApp): string {
  return !fase || fase === 'SAIU' ? rotuloSituacaoPedido(s, modalidade) : TITULO_FASE[fase];
}

export const PROXIMA_SITUACAO: Partial<Record<SituacaoPedidoApp, SituacaoPedidoApp>> = { NOVO: 'EM_SEPARACAO', EM_SEPARACAO: 'PRONTO', PRONTO: 'CONCLUIDO' };

export function rotuloAvancar(de: SituacaoPedidoApp, modalidade: ModalidadeApp): string | null {
  switch (PROXIMA_SITUACAO[de]) {
    case 'EM_SEPARACAO':
      return 'Aceitar pedido';
    case 'PRONTO':
      return modalidade === 'RETIRADA' ? 'Avisar que está pronto' : 'Saiu para entrega';
    case 'CONCLUIDO':
      return modalidade === 'RETIRADA' ? 'Cliente retirou' : 'Entregue';
    default:
      return null;
  }
}

export const pedidoTerminado = (s: SituacaoPedidoApp) => s === 'CONCLUIDO' || s === 'CANCELADO';

const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/** "Sex, 13 nov, 09:00 às 11:00" (sem "Hoje" e "Amanhã": o painel mostra a data). */
export function textoFaixa(f: { data: string; inicio: string; fim: string }): string {
  const [, m, d] = f.data.split('-').map(Number);
  const dia = DIAS[new Date(`${f.data}T12:00:00Z`).getUTCDay()];
  return `${dia}, ${d} ${MESES[m - 1]}, ${f.inicio} às ${f.fim}`;
}

type EnderecoApp = { cep: string; rua: string; numero: string; semNumero: boolean; complemento: string; bairro: string; cidade: string; uf: string; localizacao?: { latitude: number; longitude: number; precisaoMetros: number } | null };

export const textoEndereco = (e: EnderecoApp) =>
  `${e.rua}, ${e.semNumero ? 's/n' : e.numero}${e.complemento ? ` – ${e.complemento}` : ''} – ${e.bairro}, ${e.cidade}/${e.uf} – CEP ${e.cep.length === 8 ? `${e.cep.slice(0, 5)}-${e.cep.slice(5)}` : e.cep}`;

/** Link do mapa: pelo ponto do cliente quando houver, senão pelo endereço digitado (cópia de `linkMapa`). */
export function linkMapa(e: EnderecoApp): string {
  const l = e.localizacao;
  if (l) return `https://www.google.com/maps/search/?api=1&query=${l.latitude},${l.longitude}`;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(textoEndereco(e))}`;
}

/** Acima disso o ponto é aproximado (cópia de `PRECISAO_BOA_METROS`). */
export const PRECISAO_BOA_METROS = 100;

export const linkWhatsApp = (telefone: string, mensagem: string) => `https://wa.me/55${telefone.replace(/\D/g, '')}?text=${encodeURIComponent(mensagem)}`;

export function mensagemWhatsApp(tipo: 'contato' | 'proposta', p: { numero: number; clienteNome: string }, empresa: string, linkAcompanhamento: string): string {
  const primeiro = p.clienteNome.trim().split(/\s+/)[0];
  if (tipo === 'proposta') return `Olá, ${primeiro}! Aqui é da ${empresa}. Precisamos mudar uma coisa no seu pedido nº ${p.numero}. Confira e confirme por aqui: ${linkAcompanhamento}`;
  return `Olá, ${primeiro}! Aqui é da ${empresa}, sobre o seu pedido nº ${p.numero}. Acompanhe por aqui: ${linkAcompanhamento}`;
}

// Venda pelo aplicativo: cópias de packages/shared/src/pedidos.ts (conferidas em pedidos-app.test.ts).

export interface ItemCatalogoApp {
  codigo: string;
  nome: string;
  precoCentavos: number;
  precoDeCentavos?: number;
  unidade?: string;
  categoria?: string;
  estoque?: number;
  codigoBarras?: string;
  foto?: string;
}

const simplificarBusca = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const semZerosAEsquerda = (t: string) => t.replace(/^0+(?=\d)/, '');

/** Só dígitos procura primeiro o código ou o código de barras exatos; senão, as palavras sem acento. */
export function buscarNoCatalogo<T extends ItemCatalogoApp>(itens: readonly T[], termo: string, limite = 30): T[] {
  const t = termo.trim();
  if (!t) return [];
  if (/^\d+$/.test(t)) {
    const c = semZerosAEsquerda(t);
    const iguais = itens.filter((i) => semZerosAEsquerda(i.codigo) === c || (!!i.codigoBarras && semZerosAEsquerda(i.codigoBarras) === c));
    if (iguais.length) return iguais.slice(0, limite);
  }
  const palavras = simplificarBusca(t).split(/\s+/).filter(Boolean);
  return itens.filter((i) => {
    const texto = simplificarBusca(`${i.nome} ${i.codigo} ${i.codigoBarras ?? ''} ${i.categoria ?? ''}`);
    return palavras.every((p) => texto.includes(p));
  }).slice(0, limite);
}

export const descontoMaximoCentavos = (subtotalCentavos: number, percentual: number) => Math.floor((subtotalCentavos * percentual) / 100);

export function normalizarCelular(v: string): string | null {
  let d = (v ?? '').replace(/\D/g, '');
  if (d.length === 13 && d.startsWith('55')) d = d.slice(2);
  if (!/^[1-9][1-9]9\d{8}$/.test(d)) return null;
  return d;
}

export function normalizarCep(v: string): string | null {
  const d = (v ?? '').replace(/\D/g, '');
  return /^\d{8}$/.test(d) && d !== '00000000' ? d : null;
}

/** "4,99", "R$ 1.234,56" ou "4.99" em centavos; nulo se não for número (cópia de `centavosDe`). */
export function centavosDoTexto(v: string): number | null {
  let s = v.trim().replace(/^R\$\s*/i, '');
  if (!/^-?[\d.,]+$/.test(s) || !/\d/.test(s)) return null;
  const ultimaVirgula = s.lastIndexOf(',');
  const ultimoPonto = s.lastIndexOf('.');
  if (ultimaVirgula > ultimoPonto) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(/,/g, '');
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

export type MudancaApp = { codigo: string; nome: string; tipo: 'PRECO' | 'ESTOQUE'; antes: number; depois: number } | { codigo: string; nome: string; tipo: 'SUMIU' };

export function textoDaMudanca(m: MudancaApp): string {
  if (m.tipo === 'SUMIU') return `Um produto do carrinho (${m.nome}) não está mais disponível.`;
  if (m.tipo === 'ESTOQUE') return `${m.nome}: só ${m.depois === 1 ? 'resta 1' : `restam ${m.depois}`}.`;
  return `${m.nome}: o preço mudou de ${formatarCentavos(m.antes)} para ${formatarCentavos(m.depois)}.`;
}

/** Um produto do carrinho do vendedor. */
export interface ItemVendaApp {
  codigo: string;
  nome: string;
  precoCentavos: number;
  quantidade: number;
  estoque?: number;
  observacao?: string;
}

export const MAX_QUANTIDADE_ITEM = 999;

/** Soma ao que já está no carrinho, sem passar do estoque nem do máximo; o aviso diz quando parou. */
export function somarAoCarrinho(carrinho: readonly ItemVendaApp[], item: ItemCatalogoApp, quantos = 1): { carrinho: ItemVendaApp[]; aviso: string | null } {
  const limite = Math.min(item.estoque ?? MAX_QUANTIDADE_ITEM, MAX_QUANTIDADE_ITEM);
  const atual = carrinho.find((i) => i.codigo === item.codigo);
  const desejada = (atual?.quantidade ?? 0) + quantos;
  const quantidade = Math.max(0, Math.min(desejada, limite));
  const aviso = desejada > limite ? `${item.nome}: ${item.estoque !== undefined && item.estoque <= MAX_QUANTIDADE_ITEM ? `só há ${limite} em estoque` : `até ${limite} por pedido`}.` : null;
  if (quantidade === 0) return { carrinho: carrinho.filter((i) => i.codigo !== item.codigo), aviso };
  const novo: ItemVendaApp = { ...atual, codigo: item.codigo, nome: item.nome, precoCentavos: item.precoCentavos, quantidade, ...(item.estoque !== undefined ? { estoque: item.estoque } : {}) };
  return { carrinho: atual ? carrinho.map((i) => (i.codigo === item.codigo ? novo : i)) : [...carrinho, novo], aviso };
}

/** Depois da recusa por mudança: o carrinho fica com o preço e a quantidade que o servidor conferiu. */
export function carrinhoConferido(carrinho: readonly ItemVendaApp[], conferidos: readonly { codigo: string; quantidade: number; precoCentavos: number }[]): ItemVendaApp[] {
  const porCodigo = new Map(conferidos.map((c) => [c.codigo, c]));
  return carrinho.flatMap((i) => {
    const c = porCodigo.get(i.codigo);
    return c && c.quantidade > 0 ? [{ ...i, quantidade: c.quantidade, precoCentavos: c.precoCentavos }] : [];
  });
}
