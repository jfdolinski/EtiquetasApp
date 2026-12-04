import { createHmac, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { expect, test, type Page } from '@playwright/test';
import { API, pedir, sql, superToken, type EmpresaTeste } from './apoio';
import { deslocar, empresaComBase, enderecoConhecido, entregadorOnline } from './apoio-entregas';

/** Integração com o FarmaERP (docs/FARMAERP.md): rotas /erp/v1, pedidos com ack e webhook assinado. */

const longeDeTudo = () => ({ lat: -16 - Math.random() * 2, lon: -54 - Math.random() * 2 });
const ip = () => `10.98.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
const SEMPRE_ABERTA = Array.from({ length: 7 }, () => [{ inicio: '00:00', fim: '23:59' }]);
const ITENS = [{ codigo: '10', nome: 'Dipirona 500 mg', precoCentavos: 1290, estoque: 50, codigoBarras: '7890000000001' }];
const PORTA = 8095;

/** Chamada às rotas do FarmaERP, como ele faz: sem seguir redirecionamento. */
async function erp(caminho: string, opcoes: { chave?: string; metodo?: string; corpo?: unknown; cnpj?: string } = {}) {
  const r = await fetch(`${API}/erp/v1${caminho}`, {
    method: opcoes.metodo ?? 'GET',
    redirect: 'manual',
    headers: { ...(opcoes.chave ? { Authorization: `Bearer ${opcoes.chave}` } : {}), ...(opcoes.cnpj !== undefined ? { 'X-Store-Cnpj': opcoes.cnpj } : {}), ...(opcoes.corpo !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: opcoes.corpo !== undefined ? JSON.stringify(opcoes.corpo) : undefined,
  });
  return { status: r.status, j: await r.json().catch(() => null) };
}

const entrega = (endereco: string, extra: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  sale: { code: `3-${Math.floor(Math.random() * 999999)}`, sold_at: new Date().toISOString(), total: '57.80', items: [{ description: 'DIPIRONA 500MG C/10 COMP', quantity: '2' }] },
  recipient: { name: 'Maria Exemplo', phone: '41999990000' },
  address: endereco,
  note: 'Interfone quebrado',
  paid: true,
  amount_to_collect: '0.00',
  ...extra,
});

async function lojaFarmaerp() {
  const tokenSuper = await superToken();
  const emp = await empresaComBase(tokenSuper);
  const C = longeDeTudo();
  expect((await pedir('PUT', '/entregas/config', { token: emp.adminToken, corpo: { base: { ...C, endereco: 'Rua da Farmácia, 1' }, raioAtendimentoKm: 10 } })).status).toBe(200);
  await sql(`UPDATE empresas SET nome_fantasia = $2 WHERE id = $1`, [emp.id, `Farmácia ${emp.id.slice(0, 4)}`]);
  const r = await pedir('POST', '/entregas/farmaerp/chave', { token: emp.adminToken });
  expect(r.status, JSON.stringify(r.j)).toBe(200);
  return { tokenSuper, emp, C, chave: r.j.chave as string, nome: `Farmácia ${emp.id.slice(0, 4)}` };
}

async function fazerChamada(t: string, ent: { id: string; token: string }, chamadaId: string, C: { lat: number; lon: number }, D: { lat: number; lon: number }) {
  await pedir('POST', `/entregas/chamadas/${chamadaId}/parar-distribuicao`, { token: t });
  expect((await pedir('POST', `/entregas/chamadas/${chamadaId}/oferecer`, { token: t, corpo: { entregadorId: ent.id } })).status).toBeLessThan(300);
  const of = await pedir('GET', '/entregador/oferta', { token: ent.token });
  await pedir('POST', `/entregador/ofertas/${of.j.id}/aceitar`, { token: ent.token });
  const av = (corpo: Record<string, unknown>) => pedir('POST', `/entregador/chamadas/${chamadaId}/avancar`, { token: ent.token, corpo });
  await av({ para: 'NA_COLETA', ...C, precisao: 5 });
  await av({ para: 'COLETADA', ...C, volumes: 1 });
  await av({ para: 'NO_DESTINO', ...D, precisao: 5 });
  const codigo = (await pedir('GET', `/entregas/chamadas/${chamadaId}`, { token: t })).j.codigoConfirmacao;
  expect((await av({ para: 'CONCLUIDA', ...D, codigo, volumesEntregues: 1 })).j.situacao).toBe('CONCLUIDA');
}

const linhaDaEntrega = async (empresaId: string, codigo: string) => (await sql(`SELECT * FROM pedidos_erp_entrega WHERE empresa_id = $1 AND codigo = $2`, [empresaId, codigo]))[0];

test('FarmaERP: chave, loja inativa, outra loja, entrega repetida, cancelamento e limite', async () => {
  test.setTimeout(120_000);
  const { tokenSuper, emp, C, chave, nome } = await lojaFarmaerp();
  const outra = await lojaFarmaerp();

  expect(await erp('/ping')).toEqual({ status: 401, j: { code: 'BAD_KEY' } });
  expect(await erp('/ping', { chave: 'flw_chaveQueNaoExiste_123456' })).toEqual({ status: 401, j: { code: 'BAD_KEY' } });
  expect(await erp('/ping', { chave: 'nao-e-chave' })).toEqual({ status: 401, j: { code: 'BAD_KEY' } });
  const [{ cnpj }] = await sql(`SELECT cnpj FROM empresas WHERE id = $1`, [emp.id]);
  expect(await erp('/ping', { chave })).toEqual({ status: 200, j: { store: nome, cnpj } });
  // CNPJ da filial junto com a chave: o mesmo (com máscara) passa; outro ou inválido é recusado.
  const comMascara = `${cnpj.slice(0, 2)}.${cnpj.slice(2, 5)}.${cnpj.slice(5, 8)}/${cnpj.slice(8, 12)}-${cnpj.slice(12)}`;
  expect((await erp('/ping', { chave, cnpj: comMascara })).status).toBe(200);
  expect(await erp('/ping', { chave, cnpj: cnpj === '11444777000161' ? '11222333000181' : '11444777000161' })).toEqual({ status: 403, j: { code: 'CNPJ_MISMATCH' } });
  expect(await erp('/ping', { chave, cnpj: '123' })).toEqual({ status: 422, j: { code: 'INVALID_CNPJ' } });
  expect((await erp('/deliveries', { chave, metodo: 'POST', cnpj: '11444777000161', corpo: {} })).status).toBe(cnpj === '11444777000161' ? 422 : 403);
  // A chave da API da etapa 14 não entra aqui, nem esta lá.
  expect((await pedir('GET', '/integracao/entregas/v1/chamadas?referencia=x', { token: chave })).status).toBe(401);

  // Entrega nova, repetida e inválida.
  const D = deslocar(C, 1500);
  await enderecoConhecido('Rua das Flores, 100 - Centro', D);
  const e1 = entrega('Rua das Flores, 100 - Centro');
  const criada = await erp('/deliveries', { chave, metodo: 'POST', corpo: e1 });
  expect(criada.status).toBe(201);
  expect(criada.j.id).toMatch(/^FE-\d+$/);
  expect(await erp('/deliveries', { chave, metodo: 'POST', corpo: e1 })).toEqual({ status: 200, j: { id: criada.j.id } });
  expect(await erp('/deliveries', { chave, metodo: 'POST', corpo: { ...entrega(''), address: '  ' } })).toEqual({ status: 422, j: { code: 'INVALID_ADDRESS' } });
  expect(await erp('/deliveries', { chave, metodo: 'POST', corpo: { ...entrega('Rua X, 1'), id: 'x' } })).toEqual({ status: 422, j: { code: 'INVALID_ID' } });

  // Em segundo plano: o endereço vai para o mapa e a chamada abre sozinha.
  await expect.poll(async () => (await linhaDaEntrega(emp.id, criada.j.id))?.chamada_id ?? null, { timeout: 30_000 }).not.toBeNull();
  const painel = (await pedir('GET', '/entregas/pedidos-erp', { token: emp.adminToken })).j;
  const linha = painel.pedidos.find((p: { codigo: string }) => p.codigo === criada.j.id);
  expect(linha).toMatchObject({ origem: 'FARMAERP', cliente: 'Maria Exemplo', observacao: 'Já pago na loja, nada a cobrar. Interfone quebrado', farmaerp: { venda: e1.sale.code, totalCentavos: 5780, cancelada: false } });
  const chamada = (await pedir('GET', `/entregas/chamadas/${linha.chamada.id}`, { token: emp.adminToken })).j;
  expect(chamada.observacao).toBe(`FarmaERP · venda ${e1.sale.code}`);
  expect(JSON.stringify(chamada)).not.toContain('DIPIRONA');

  // Outra loja não cancela; esta cancela (a chamada aberta é cancelada), e repetir também dá 200.
  expect(await erp(`/deliveries/${criada.j.id}/cancel`, { chave: outra.chave, metodo: 'POST', corpo: { reason: 'sale_cancelled' } })).toEqual({ status: 404, j: { code: 'NOT_FOUND' } });
  // Na outra loja, o mesmo id do FarmaERP é outra entrega, com a numeração dela.
  expect((await erp('/deliveries', { chave: outra.chave, metodo: 'POST', corpo: e1 })).status).toBe(201);
  expect(await erp(`/deliveries/${criada.j.id}/cancel`, { chave, metodo: 'POST', corpo: { reason: 'sale_cancelled' } })).toEqual({ status: 200, j: { id: criada.j.id } });
  expect((await erp(`/deliveries/${criada.j.id}/cancel`, { chave, metodo: 'POST', corpo: { reason: 'sale_cancelled' } })).status).toBe(200);
  expect((await pedir('GET', `/entregas/chamadas/${linha.chamada.id}`, { token: emp.adminToken })).j.situacao).toBe('CANCELADA');
  expect((await pedir('POST', '/entregas/chamadas', { token: emp.adminToken, corpo: { tipo: 'ENTREGA', origem: { ...C, endereco: 'Rua da Farmácia, 1', contato: '', telefone: '', instrucoes: '' }, destino: { ...D, endereco: 'Rua das Flores, 100', contato: '', telefone: '', instrucoes: '' }, serieEsperada: null, observacao: '', pedidoErpId: linha.id } })).j.message).toMatch(/foi cancelada/);

  // Entregue não cancela.
  const e2 = entrega('Rua das Flores, 100 - Centro');
  const segunda = (await erp('/deliveries', { chave, metodo: 'POST', corpo: e2 })).j.id;
  await expect.poll(async () => (await linhaDaEntrega(emp.id, segunda))?.chamada_id ?? null, { timeout: 30_000 }).not.toBeNull();
  const ent = await entregadorOnline(tokenSuper, deslocar(C, 40), `Fê${randomUUID().slice(0, 4)} Teste`);
  await fazerChamada(emp.adminToken, ent, (await linhaDaEntrega(emp.id, segunda)).chamada_id, C, D);
  expect(await erp(`/deliveries/${segunda}/cancel`, { chave, metodo: 'POST', corpo: { reason: 'sale_cancelled' } })).toEqual({ status: 409, j: { code: 'ALREADY_DELIVERED' } });

  // Endereço que o mapa não acha: fica esperando a empresa, sem recusar a venda.
  await enderecoConhecido('Lugar Que Nao Existe, 9', null);
  const sem = (await erp('/deliveries', { chave, metodo: 'POST', corpo: entrega('Lugar Que Nao Existe, 9') })).j.id;
  await expect.poll(async () => (await linhaDaEntrega(emp.id, sem))?.mensagem ?? '', { timeout: 30_000 }).toMatch(/não achado no mapa/);

  // Ignorar na tela conta como cancelamento (o FarmaERP recebe "cancelled") e não volta para a lista.
  const linhaSem = await linhaDaEntrega(emp.id, sem);
  expect((await pedir('POST', `/entregas/pedidos-erp/${linhaSem.id}/ignorar`, { token: emp.adminToken })).status).toBe(200);
  expect((await linhaDaEntrega(emp.id, sem)).cancelado_em).not.toBeNull();
  expect((await pedir('POST', `/entregas/pedidos-erp/${linhaSem.id}/voltar`, { token: emp.adminToken })).status).toBe(409);
  expect((await erp(`/deliveries/${sem}/cancel`, { chave, metodo: 'POST', corpo: { reason: 'sale_cancelled' } })).status).toBe(200);

  // Em rota: o entregador aceitou e a venda é cancelada; a chamada é cancelada como no site.
  const e3 = entrega('Rua das Flores, 100 - Centro');
  const terceira = (await erp('/deliveries', { chave, metodo: 'POST', corpo: e3 })).j.id;
  await expect.poll(async () => (await linhaDaEntrega(emp.id, terceira))?.chamada_id ?? null, { timeout: 30_000 }).not.toBeNull();
  const ch3 = (await linhaDaEntrega(emp.id, terceira)).chamada_id;
  await pedir('POST', `/entregas/chamadas/${ch3}/parar-distribuicao`, { token: emp.adminToken });
  await pedir('POST', `/entregas/chamadas/${ch3}/oferecer`, { token: emp.adminToken, corpo: { entregadorId: ent.id } });
  const of3 = await pedir('GET', '/entregador/oferta', { token: ent.token });
  await pedir('POST', `/entregador/ofertas/${of3.j.id}/aceitar`, { token: ent.token });
  await pedir('POST', `/entregador/chamadas/${ch3}/avancar`, { token: ent.token, corpo: { para: 'NA_COLETA', ...C, precisao: 5 } });
  await pedir('POST', `/entregador/chamadas/${ch3}/avancar`, { token: ent.token, corpo: { para: 'COLETADA', ...C, volumes: 1 } });
  expect(await erp(`/deliveries/${terceira}/cancel`, { chave, metodo: 'POST', corpo: { reason: 'sale_cancelled' } })).toEqual({ status: 200, j: { id: terceira } });
  expect((await pedir('GET', '/entregador/chamadas', { token: ent.token })).j.map((c: { id: string }) => c.id)).not.toContain(ch3);
  expect((await pedir('GET', `/entregas/chamadas/${ch3}`, { token: emp.adminToken })).j.situacao).toBe('CANCELADA');

  // Loja inativa.
  await sql(`UPDATE empresas SET ativa = false WHERE id = $1`, [emp.id]);
  expect(await erp('/ping', { chave })).toEqual({ status: 403, j: { code: 'STORE_INACTIVE' } });
  await sql(`UPDATE empresas SET ativa = true WHERE id = $1`, [emp.id]);

  // Registro: rota, status e loja, sem a chave nem o corpo.
  const registro = await sql(`SELECT metodo, rota, status FROM chamadas_farmaerp WHERE empresa_id = $1`, [emp.id]);
  expect(registro.map((r) => `${r.metodo} ${r.rota} ${r.status}`)).toEqual(expect.arrayContaining(['GET /api/erp/v1/ping 200', 'POST /api/erp/v1/deliveries 201', 'POST /api/erp/v1/deliveries/:id/cancel 409', 'GET /api/erp/v1/ping 403']));
  expect(JSON.stringify(registro)).not.toContain('flw_');

  // Limite de 120 por minuto por chave.
  let ultimo = 200;
  for (let i = 0; i < 125 && ultimo !== 429; i++) ultimo = (await erp('/ping', { chave: outra.chave })).status;
  expect(ultimo).toBe(429);
  expect(await erp('/ping', { chave: outra.chave })).toEqual({ status: 429, j: { code: 'RATE_LIMITED' } });
  expect((await erp('/ping', { chave })).status).toBe(200);

  // Outra chave: a anterior para na hora.
  const nova = (await pedir('POST', '/entregas/farmaerp/chave', { token: emp.adminToken })).j.chave;
  expect((await erp('/ping', { chave })).status).toBe(401);
  expect((await erp('/ping', { chave: nova })).status).toBe(200);
  await sql(`UPDATE entregadores SET online = false WHERE id = $1`, [ent.id]);
});

test('FarmaERP: duas vendas na mesma chamada, a primeira entregue e a segunda cancelada', async () => {
  test.setTimeout(120_000);
  const { tokenSuper, emp, C, chave } = await lojaFarmaerp();
  await sql(`UPDATE integracoes_farmaerp SET chamar_automatico = false WHERE empresa_id = $1`, [emp.id]);
  const P1 = deslocar(C, 800);
  const P2 = deslocar(C, 1600);
  await enderecoConhecido('Rua Um, 1 - Centro', P1);
  await enderecoConhecido('Rua Dois, 2 - Centro', P2);
  const a = (await erp('/deliveries', { chave, metodo: 'POST', corpo: entrega('Rua Um, 1 - Centro') })).j.id;
  const b = (await erp('/deliveries', { chave, metodo: 'POST', corpo: entrega('Rua Dois, 2 - Centro') })).j.id;
  await expect.poll(async () => (await linhaDaEntrega(emp.id, b))?.preparado_em ?? null, { timeout: 30_000 }).not.toBeNull();
  await expect.poll(async () => (await linhaDaEntrega(emp.id, a))?.mensagem ?? '', { timeout: 30_000 }).toMatch(/Esperando a empresa/);
  const [la, lb] = [await linhaDaEntrega(emp.id, a), await linhaDaEntrega(emp.id, b)];
  const r = (await pedir('POST', '/entregas/juntar', { token: emp.adminToken, corpo: { pedidoIds: [], pedidoErpIds: [la.id, lb.id] } })).j;
  expect(r.observacao).toContain('FarmaERP · venda');
  const c = await pedir('POST', '/entregas/chamadas', { token: emp.adminToken, corpo: { tipo: 'ENTREGA', origem: r.origem, destino: r.destino, serieEsperada: null, observacao: r.observacao, pedidoId: null, pedidoErpId: r.pedidoErpId, paradasExtras: r.paradasExtras } });
  expect(c.status, JSON.stringify(c.j)).toBe(201);
  const ent = await entregadorOnline(tokenSuper, deslocar(C, 40), `Duo${randomUUID().slice(0, 4)} Teste`);
  await pedir('POST', `/entregas/chamadas/${c.j.id}/oferecer`, { token: emp.adminToken, corpo: { entregadorId: ent.id } });
  const of = await pedir('GET', '/entregador/oferta', { token: ent.token });
  await pedir('POST', `/entregador/ofertas/${of.j.id}/aceitar`, { token: ent.token });
  const av = (corpo: Record<string, unknown>) => pedir('POST', `/entregador/chamadas/${c.j.id}/avancar`, { token: ent.token, corpo });
  await av({ para: 'NA_COLETA', ...C, precisao: 5 });
  await av({ para: 'COLETADA', ...C, volumes: 2 });
  // Primeira parada (a venda "a", pelo menor caminho) entregue; a chamada segue para a segunda.
  await av({ para: 'NO_DESTINO', ...P1, precisao: 5 });
  const codigo = (await pedir('GET', `/entregas/chamadas/${c.j.id}`, { token: emp.adminToken })).j.codigoConfirmacao;
  expect((await av({ para: 'CONCLUIDA', ...P1, codigo })).j.situacao).toBe('COLETADA');
  expect(await erp(`/deliveries/${a}/cancel`, { chave, metodo: 'POST', corpo: { reason: 'sale_cancelled' } })).toEqual({ status: 409, j: { code: 'ALREADY_DELIVERED' } });
  // A segunda ainda não foi entregue: a venda é cancelada, mas a chamada (com a outra já entregue) só ganha a anotação.
  expect((await erp(`/deliveries/${b}/cancel`, { chave, metodo: 'POST', corpo: { reason: 'sale_cancelled' } })).status).toBe(200);
  const depois = (await pedir('GET', `/entregas/chamadas/${c.j.id}`, { token: emp.adminToken })).j;
  expect(depois.situacao).toBe('COLETADA');
  expect(depois.historico.map((h: { texto: string }) => h.texto)).toEqual(expect.arrayContaining([expect.stringContaining(`entrega ${b} foi cancelada no FarmaERP`)]));
  await sql(`UPDATE entregadores SET online = false WHERE id = $1`, [ent.id]);
});

/** Loja com entrega para os pedidos do Flow. */
async function lojaDePedidos(empresa: EmpresaTeste): Promise<string> {
  const codigo = randomUUID().replace(/-/g, '').slice(0, 12);
  const config = {
    colunaCodigo: 'codigo', colunaNome: 'descricao', colunaPreco: 'preco', colunaPrecoDe: null, colunaUnidade: null, colunaCategoria: null, colunaEstoque: 'estoque', colunaCodigoBarras: null, comFotos: false,
    pedidoMinimoCentavos: null,
    modalidades: { ENTREGA: { ativa: true, precoCentavos: 500 }, AGENDADA: { ativa: false, precoCentavos: 0 }, EXPRESSA: { ativa: false, precoCentavos: 0 }, RETIRADA: { ativa: true, precoCentavos: 0 } },
    mensagem: '', enderecoRetirada: 'Rua das Flores, 100', agendamento: { dias: 3, duracaoMinutos: 120 }, impressoraFolhaId: null,
  };
  await sql(`UPDATE empresas SET horario_funcionamento = $2 WHERE id = $1`, [empresa.id, JSON.stringify(SEMPRE_ABERTA)]);
  await sql(`INSERT INTO configuracoes_pedidos (id, empresa_id, ativo, codigo_link, config, itens, quantidade_itens, dados_em, validade_minutos, atualizado_em) VALUES ($1, $2, true, $3, $4, $5, 1, now() at time zone 'utc', 120, now())`, [randomUUID(), empresa.id, codigo, JSON.stringify(config), JSON.stringify(ITENS)]);
  return codigo;
}

const CPF_CLIENTE = '52998224725';

async function novoPedido(loja: string, empresaId: string, documento = '529.982.247-25') {
  const endereco = { cep: '80000000', rua: 'Rua Exemplo', numero: '50', semNumero: false, complemento: '', bairro: 'Centro', cidade: 'Curitiba', uf: 'PR' };
  const r = await pedir('POST', `/loja/${loja}/pedidos`, { corpo: { itens: [{ codigo: '10', quantidade: 1, precoCentavos: 1290 }], nome: 'João Exemplo', telefone: '41988880000', modalidade: 'ENTREGA', endereco, agendamento: null, pagamento: 'DINHEIRO', trocoParaCentavos: 10000, observacao: 'Sem troco para 100', documento }, ip: ip() });
  expect(r.status, JSON.stringify(r.j)).toBe(201);
  return (await sql<{ id: string; numero: number }>(`SELECT id, numero FROM pedidos WHERE empresa_id = $1 ORDER BY criado_em DESC LIMIT 1`, [empresaId]))[0];
}

test('FarmaERP: pedidos pendentes com ack e webhook assinado que aguenta o 404', async () => {
  test.setTimeout(150_000);
  const recebidos: { url: string; corpo: string; cabecalhos: Record<string, string | string[] | undefined> }[] = [];
  let respostas404 = 1;
  const servidor: Server = createServer((req, res) => {
    let corpo = '';
    req.on('data', (p) => (corpo += p));
    req.on('end', () => {
      recebidos.push({ url: req.url ?? '', corpo, cabecalhos: req.headers });
      if (req.url?.endsWith('/customers/lookup')) {
        const achou = (JSON.parse(corpo) as { document: string }).document === CPF_CLIENTE;
        return void res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ customer: achou ? { code: 'C77', name: 'João' } : null }));
      }
      // A rota do FarmaERP ainda não existe: os primeiros avisos dão 404 e a fila tenta de novo.
      if (respostas404-- > 0) res.writeHead(404).end();
      else res.writeHead(200).end('ok');
    });
  });
  await new Promise<void>((ok) => servidor.listen(PORTA, ok));
  try {
    const { tokenSuper, emp, C, chave } = await lojaFarmaerp();
    const filial = randomUUID();
    expect((await pedir('PUT', '/entregas/farmaerp', { token: emp.adminToken, corpo: { filialId: filial, apiUrl: 'http://erp.exemplo.com.br', chamarAutomatico: true } })).j.message).toMatch(/https/);
    expect((await pedir('PUT', '/entregas/farmaerp', { token: emp.adminToken, corpo: { filialId: 'abc', apiUrl: 'https://erp.exemplo.com.br', chamarAutomatico: true } })).j.message).toMatch(/ID da filial/);
    expect((await pedir('PUT', '/entregas/farmaerp', { token: emp.adminToken, corpo: { filialId: filial, apiUrl: 'https://erp.exemplo.com.br', chamarAutomatico: true } })).status).toBe(200);
    // Só os testes mandam para a rede local (WEBHOOK_PERMITE_REDE_INTERNA).
    await sql(`UPDATE integracoes_farmaerp SET api_url = $2 WHERE empresa_id = $1`, [emp.id, `http://localhost:${PORTA}`]);

    const loja = await lojaDePedidos(emp);
    // Pedido feito antes de o FarmaERP buscar pela primeira vez não desce (nem vira orçamento atrasado).
    const antigo = await novoPedido(loja, emp.id);
    expect(await erp('/orders?status=pending', { chave })).toEqual({ status: 200, j: { orders: [] } });
    expect(await erp(`/orders/${antigo.numero}/ack`, { chave, metodo: 'POST', corpo: { quote_code: 'F1', result: 'created' } })).toEqual({ status: 404, j: { code: 'NOT_FOUND' } });
    await new Promise((r) => setTimeout(r, 50));
    const p1 = await novoPedido(loja, emp.id);
    // Recebido: fica no Flow até a loja aceitar (e o aviso order.created também espera).
    expect(await erp('/orders?status=pending', { chave })).toEqual({ status: 200, j: { orders: [] } });
    const aceitar = (id: string) => pedir('POST', `/pedidos/${id}/situacao`, { token: emp.adminToken, corpo: { situacao: 'EM_SEPARACAO' } });
    expect((await aceitar(p1.id)).status).toBeLessThan(300);
    const tarde = await pedir('POST', `/pedidos/${p1.id}/proposta`, { token: emp.adminToken, corpo: { itens: [{ codigo: '10', quantidade: 2 }], modalidade: 'ENTREGA', taxaCentavos: 500, descontoCentavos: 0, agendamento: null, mensagem: 'Tarde demais.' } });
    expect(tarde.status).toBe(400);
    expect(tarde.j.message).toMatch(/enviado ao FarmaERP/);
    const pendentes = await erp('/orders?status=pending', { chave });
    expect(pendentes.status).toBe(200);
    expect(pendentes.j.orders).toEqual([
      {
        id: String(p1.numero),
        status: 'new',
        fulfillment: 'delivery',
        delivery_address: 'Rua Exemplo, 50 - Centro - Curitiba/PR',
        prepaid: false,
        note: 'Sem troco para 100; Pagamento: Dinheiro, troco para R$ 100,00; Taxa de entrega R$ 5,00',
        customer: {
          name: 'João Exemplo', document: CPF_CLIENTE, phone: '41988880000', email: null, code: 'C77', found: true,
          address: { postal_code: '80000000', street: 'Rua Exemplo', number: '50', complement: null, district: 'Centro', city: 'Curitiba', state: 'PR' },
        },
        items: [{ barcode: '7890000000001', product_code: '10', quantity: '1', unit_price: '12.90' }],
      },
    ]);
    // A busca do cliente foi assinada como o webhook, com o CPF só no corpo.
    const busca = recebidos.filter((r) => r.url.endsWith('/customers/lookup')).at(-1)!;
    expect(busca.url).toBe(`/integrations/flow/branches/${filial}/customers/lookup`);
    expect(JSON.parse(busca.corpo)).toEqual({ document: CPF_CLIENTE });
    const mBusca = busca.cabecalhos['x-flow-timestamp'] as string;
    expect(busca.cabecalhos['x-flow-signature']).toBe(`sha256=${createHmac('sha256', chave).update(`${mBusca}.${busca.corpo}`).digest('hex')}`);
    // CPF que o FarmaERP não conhece: o pedido desce com found false, para o caixa cadastrar.
    const semCadastro = await novoPedido(loja, emp.id, '111.444.777-35');
    expect((await aceitar(semCadastro.id)).status).toBeLessThan(300);
    expect((await erp('/orders?status=pending', { chave })).j.orders).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: String(semCadastro.numero), customer: expect.objectContaining({ document: '11144477735', code: null, found: false }) }),
    ]));
    expect((await erp(`/orders/${semCadastro.numero}/ack`, { chave, metodo: 'POST', corpo: { quote_code: 'F000124', result: 'created' } })).status).toBe(200);
    expect((await pedir('GET', `/pedidos/${semCadastro.id}`, { token: emp.adminToken })).j).toMatchObject({ clienteDocumento: '11144477735', clienteFarmaerp: { busca: 'NAO_ENCONTRADO', codigo: null } });
    // Cancelado antes de aceitar: nunca desceu, nem como cancelado.
    const desistiu = await novoPedido(loja, emp.id);
    expect((await pedir('POST', `/pedidos/${desistiu.id}/situacao`, { token: emp.adminToken, corpo: { situacao: 'CANCELADO', motivo: 'Sem estoque' } })).status).toBeLessThan(300);
    expect((await erp('/orders?status=pending', { chave })).j.orders.map((o: { id: string }) => o.id)).not.toContain(String(desistiu.numero));
    expect(await erp('/orders?status=todos', { chave })).toEqual({ status: 422, j: { code: 'INVALID_STATUS' } });
    expect(await erp(`/orders/${p1.numero}/ack`, { chave, metodo: 'POST', corpo: { quote_code: 'F000123', result: 'talvez' } })).toEqual({ status: 422, j: { code: 'INVALID_RESULT' } });
    expect(await erp('/orders/999999/ack', { chave, metodo: 'POST', corpo: { quote_code: 'F1', result: 'created' } })).toEqual({ status: 404, j: { code: 'NOT_FOUND' } });
    expect((await erp(`/orders/${p1.numero}/ack`, { chave, metodo: 'POST', corpo: { quote_code: 'F000123', result: 'created' } })).status).toBe(200);
    expect((await erp(`/orders/${p1.numero}/ack`, { chave, metodo: 'POST', corpo: { quote_code: 'F000123', result: 'created' } })).status).toBe(200);
    expect((await erp('/orders?status=pending', { chave })).j.orders).toEqual([]);
    expect((await pedir('GET', `/pedidos/${p1.id}`, { token: emp.adminToken })).j.farmaerp).toMatchObject({ orcamento: 'F000123', resultado: 'created' });

    // Cancelado no Flow depois do ack: volta como cancelled até o novo ack.
    expect((await pedir('POST', `/pedidos/${p1.id}/situacao`, { token: emp.adminToken, corpo: { situacao: 'CANCELADO', motivo: 'Cliente desistiu' } })).status).toBeLessThan(300);
    expect((await erp('/orders?status=pending', { chave })).j.orders).toEqual([expect.objectContaining({ id: String(p1.numero), status: 'cancelled' })]);
    expect((await erp(`/orders/${p1.numero}/ack`, { chave, metodo: 'POST', corpo: { quote_code: 'F000123', result: 'cancelled' } })).status).toBe(200);
    expect((await erp('/orders?status=pending', { chave })).j.orders).toEqual([]);

    // Webhook: o order.created chega depois do 404, assinado com a chave da loja.
    const doPedido = () => recebidos.filter((r) => r.url.includes(filial) && r.corpo.includes('"order.created"') && r.corpo.includes(`"${p1.numero}"`));
    await expect.poll(() => doPedido().length, { timeout: 60_000 }).toBeGreaterThanOrEqual(2);
    const aviso = doPedido()[1];
    expect(aviso.url).toBe(`/integrations/flow/branches/${filial}/webhook`);
    expect(JSON.parse(aviso.corpo)).toEqual({ event: 'order.created', order_id: String(p1.numero) });
    const momento = aviso.cabecalhos['x-flow-timestamp'] as string;
    expect(Math.abs(Date.now() / 1000 - Number(momento))).toBeLessThan(300);
    expect(aviso.cabecalhos['x-flow-signature']).toBe(`sha256=${createHmac('sha256', chave).update(`${momento}.${aviso.corpo}`).digest('hex')}`);
    expect(aviso.cabecalhos['content-type']).toContain('application/json');

    // Entrega: aceita e sai para entrega viram avisos com o id do FarmaERP.
    const D = deslocar(C, 1500);
    await enderecoConhecido('Rua das Acacias, 7 - Centro', D);
    const e = entrega('Rua das Acacias, 7 - Centro');
    const id = (await erp('/deliveries', { chave, metodo: 'POST', corpo: e })).j.id;
    await expect.poll(async () => (await linhaDaEntrega(emp.id, id))?.chamada_id ?? null, { timeout: 30_000 }).not.toBeNull();
    const chamadaId = (await linhaDaEntrega(emp.id, id)).chamada_id;
    const ent = await entregadorOnline(tokenSuper, deslocar(C, 40), `Wil${randomUUID().slice(0, 4)} Teste`);
    await fazerChamada(emp.adminToken, ent, chamadaId, C, D);
    const status = () => recebidos.filter((r) => r.corpo.includes(e.id)).map((r) => JSON.parse(r.corpo).status);
    await expect.poll(() => [...new Set(status())].includes('delivered'), { timeout: 40_000 }).toBe(true);
    const corpo = JSON.parse(recebidos.find((r) => r.corpo.includes(e.id))!.corpo);
    expect(corpo).toMatchObject({ event: 'delivery.status', delivery_id: e.id });
    expect(Number.isNaN(new Date(corpo.at).getTime())).toBe(false);
    // Cada situação uma vez, na ordem em que o relógio viu.
    const vistos = [...new Set(status())];
    expect(vistos[vistos.length - 1]).toBe('delivered');
    expect(vistos.filter((s) => s === 'delivered')).toHaveLength(1);
    // Versão 2: o romaneio (a chamada) e o entregador vão junto.
    const avisos = recebidos.filter((r) => r.corpo.includes(e.id)).map((r) => JSON.parse(r.corpo) as { status: string; route?: { code?: string; driver?: string } });
    expect(avisos.every((x) => /^C-\d+$/.test(x.route?.code ?? ''))).toBe(true);
    expect(avisos.some((x) => x.route?.driver?.startsWith('Wil'))).toBe(true);
    await sql(`UPDATE entregadores SET online = false WHERE id = $1`, [ent.id]);

    // Endereço que o mapa não acha: o FarmaERP recebe o problema, com quem corrige e como.
    await enderecoConhecido('Avenida Sem Numero - Bairro - Curitiba/PR', null);
    const ruim = entrega('Avenida Sem Numero - Bairro - Curitiba/PR');
    const idRuim = (await erp('/deliveries', { chave, metodo: 'POST', corpo: ruim })).j.id;
    const problemas = () => recebidos.filter((r) => r.corpo.includes(ruim.id) && r.corpo.includes('"delivery.problem"')).map((r) => JSON.parse(r.corpo));
    await expect.poll(() => problemas().length, { timeout: 40_000 }).toBe(1);
    expect(problemas()[0]).toMatchObject({ event: 'delivery.problem', delivery_id: ruim.id, flow_id: idRuim, problem: { code: 'ADDRESS_NOT_FOUND', fixed_in: 'farmaerp' } });
    expect(problemas()[0].problem.fix).toMatch(/número/);
    const avisoProblema = recebidos.find((r) => r.corpo.includes(ruim.id) && r.corpo.includes('"delivery.problem"'))!;
    const mProblema = avisoProblema.cabecalhos['x-flow-timestamp'] as string;
    expect(avisoProblema.cabecalhos['x-flow-signature']).toBe(`sha256=${createHmac('sha256', chave).update(`${mProblema}.${avisoProblema.corpo}`).digest('hex')}`);

    // Endereço corrigido que o mapa também não acha: o problema vai de novo.
    expect(await erp(`/deliveries/${idRuim}/address`, { chave, metodo: 'POST', corpo: { address: 'x' } })).toEqual({ status: 422, j: { code: 'INVALID_ADDRESS' } });
    expect(await erp(`/deliveries/FE-999999/address`, { chave, metodo: 'POST', corpo: { address: 'Rua Qualquer, 1' } })).toEqual({ status: 404, j: { code: 'NOT_FOUND' } });
    await enderecoConhecido('Avenida Sem Numero, S/N, Bairro, Curitiba, PR', null);
    expect(await erp(`/deliveries/${idRuim}/address`, { chave, metodo: 'POST', corpo: { address: 'Avenida Sem Numero, S/N, Bairro, Curitiba, PR' } })).toEqual({ status: 200, j: { id: idRuim } });
    await expect.poll(() => problemas().length, { timeout: 40_000 }).toBe(2);

    // Agora com o endereço que o mapa acha: a chamada abre sozinha e o problema acaba (problem: null).
    await enderecoConhecido('Avenida Sem Numero, 120, Bairro, Curitiba, PR, 80000-000', D);
    expect((await erp(`/deliveries/${idRuim}/address`, { chave, metodo: 'POST', corpo: { address: 'Avenida Sem Numero, 120, Bairro, Curitiba, PR, 80000-000' } })).status).toBe(200);
    await expect.poll(async () => (await linhaDaEntrega(emp.id, idRuim))?.chamada_id ?? null, { timeout: 30_000 }).not.toBeNull();
    await expect.poll(() => problemas().at(-1)?.problem, { timeout: 40_000 }).toBeNull();
    expect(problemas()).toHaveLength(3);
    // Com a chamada aberta, o endereço não muda mais por aqui.
    expect(await erp(`/deliveries/${idRuim}/address`, { chave, metodo: 'POST', corpo: { address: 'Outra Rua, 5, Curitiba, PR' } })).toEqual({ status: 409, j: { code: 'ALREADY_ASSIGNED' } });
  } finally {
    await new Promise((ok) => servidor.close(ok));
  }
});

test('Site: gerar a chave do FarmaERP e ver a venda em Pedidos do ERP', async ({ page }) => {
  test.setTimeout(90_000);
  const { emp, C, chave } = await lojaFarmaerp();
  await enderecoConhecido('Rua dos Ipes, 3 - Centro', deslocar(C, 900));
  await sql(`UPDATE integracoes_farmaerp SET chamar_automatico = false WHERE empresa_id = $1`, [emp.id]);
  const e = entrega('Rua dos Ipes, 3 - Centro');
  const id = (await erp('/deliveries', { chave, metodo: 'POST', corpo: e })).j.id;
  await expect.poll(async () => (await linhaDaEntrega(emp.id, id))?.preparado_em ?? null, { timeout: 30_000 }).not.toBeNull();

  const erros: string[] = [];
  page.on('pageerror', (x) => erros.push(x.message));
  page.on('console', (m) => m.type() === 'error' && erros.push(`${m.text()} @ ${m.location().url}`));
  await page.route('https://tile.openstreetmap.org/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: Buffer.alloc(0) }));
  await page.setViewportSize({ width: 1400, height: 1000 });
  await entrar(page, emp.adminEmail, emp.adminSenha);
  await page.getByRole('link', { name: 'Entregas' }).click();
  await page.getByRole('tab', { name: 'Integração' }).click();
  const bloco = page.getByTestId('farmaerp');
  await expect(bloco).toContainText('Ligada');
  page.once('dialog', (d) => void d.accept());
  await bloco.getByRole('button', { name: 'Gerar outra chave' }).click();
  await expect(page.getByTestId('chave-farmaerp')).toContainText('flw_');
  await expect(page.getByTestId('flow-url')).toHaveText(/\/api$/);
  const nova = (await page.getByTestId('chave-farmaerp').textContent())!.trim();
  await page.getByRole('button', { name: 'Já copiei' }).click();
  expect((await erp('/ping', { chave })).status).toBe(401);
  await expect(bloco.getByTestId('passo-farmaerp-2')).toHaveAttribute('data-feito', 'nao');
  expect((await erp('/ping', { chave: nova })).status).toBe(200);
  // O passo 2 fica verde quando o FarmaERP se conecta com a chave nova.
  await expect(bloco.getByTestId('farmaerp-conectou')).toBeVisible({ timeout: 30_000 });
  await expect(bloco.getByTestId('passo-farmaerp-2')).toHaveAttribute('data-feito', 'sim');
  await expect(bloco.getByTestId('cnpj-farmaerp')).toHaveText(/^\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}$/);
  // Cola a frase que o FarmaERP mostra: o Flow tira o ID da filial.
  const filial = randomUUID();
  await expect(bloco.getByTestId('passo-farmaerp-3')).toHaveAttribute('data-feito', 'nao');
  await bloco.getByLabel('Texto do aviso que o FarmaERP mostra').fill(`Aviso do Flow para esta filial: /integrations/flow/branches/${filial}/webhook, no endereço da API do FarmaERP.`);
  await expect(bloco.getByText(`Filial reconhecida: ${filial}`)).toBeVisible();
  await expect(bloco.getByText('Falta o endereço da API do FarmaERP')).toBeVisible();
  await bloco.getByLabel('Endereço da API do FarmaERP').fill('https://erp.exemplo.com.br/');
  await bloco.getByRole('button', { name: 'Salvar' }).click();
  await expect(bloco.getByText('Salvo.')).toBeVisible();
  await expect(bloco.getByTestId('passo-farmaerp-3')).toHaveAttribute('data-feito', 'sim');
  const [salva] = await sql(`SELECT filial_id, api_url FROM integracoes_farmaerp WHERE empresa_id = $1`, [emp.id]);
  expect(salva).toEqual({ filial_id: filial, api_url: 'https://erp.exemplo.com.br' });

  await page.getByRole('tab', { name: 'Pedidos do ERP' }).click();
  const linha = page.getByTestId('pedido-erp').filter({ hasText: id });
  await expect(linha).toContainText('Maria Exemplo');
  await expect(linha).toContainText('Esperando a empresa chamar o entregador');
  await linha.getByText(`FarmaERP · venda ${e.sale.code}`).click();
  await expect(linha.getByTestId('venda-farmaerp')).toContainText('2 × DIPIRONA 500MG C/10 COMP');
  await expect(linha.getByTestId('venda-farmaerp')).toContainText('pago no balcão');
  expect(erros).toEqual([]);
});

test('ERP por API: o FarmaERP já vem cadastrado e Consultas SQL leva para Entregas › Integração', async ({ page }) => {
  test.setTimeout(90_000);
  const { tokenSuper, emp } = await lojaFarmaerp();
  const erps = await pedir('GET', '/erps', { token: tokenSuper });
  const farma = erps.j.find((e: { nome: string }) => e.nome === 'FarmaERP');
  expect(farma).toMatchObject({ tipoBanco: 'API', totalConsultas: 0 });
  // ERP por API não tem consultas nem cópia para a empresa.
  expect((await pedir('POST', `/erps/${farma.id}/consultas`, { token: tokenSuper, corpo: { nome: 'X', sql: 'SELECT 1 AS a' } })).status).toBe(400);
  expect((await pedir('PATCH', `/empresas/${emp.id}`, { token: tokenSuper, corpo: { sistemaErpId: farma.id } })).status).toBe(200);
  const copiar = await pedir('POST', '/erp-empresa/copiar', { token: emp.adminToken, corpo: { conexaoId: randomUUID() } });
  expect(copiar.status).toBe(400);
  expect(copiar.j.message).toMatch(/Entregas › Integração/);

  const erros: string[] = [];
  page.on('pageerror', (x) => erros.push(x.message));
  page.on('console', (m) => m.type() === 'error' && erros.push(`${m.text()} @ ${m.location().url}`));
  await page.setViewportSize({ width: 1400, height: 1000 });
  await entrar(page, emp.adminEmail, emp.adminSenha);
  await page.goto('/consultas');
  const painel = page.getByTestId('erp-por-api');
  await expect(painel).toContainText('FarmaERP (por API)');
  await painel.getByRole('link', { name: 'Abrir Entregas › Integração' }).click();
  await expect(page.getByRole('tab', { name: 'Integração' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('farmaerp')).toContainText('Ligada');
  expect(erros).toEqual([]);
});

test('Pedidos: produtos lidos da API do FarmaERP, assinados, em páginas, e a loja mostra', async ({ page }) => {
  test.setTimeout(120_000);
  const pedidos: { url: string; cabecalhos: Record<string, string | string[] | undefined> }[] = [];
  let respostas404 = 1;
  const servidor: Server = createServer((req, res) => {
    pedidos.push({ url: req.url ?? '', cabecalhos: req.headers });
    if (!req.url?.includes('/products')) return void res.writeHead(200).end('ok');
    // A rota ainda não existe no FarmaERP: a tela mostra o motivo e nada é apagado.
    if (respostas404-- > 0) return void res.writeHead(404).end();
    const segunda = req.url.includes('cursor=p2');
    const corpo = segunda
      ? { products: [{ code: '11', barcode: '7891000100103', name: 'Soro fisiológico', price: 7.5, unit: 'FR', category: 'Higiene', stock: '3' }], next_cursor: null }
      : {
          products: [
            { code: '10', barcode: '7890000000001', name: 'Dipirona 500 mg', price: '12.90', list_price: '15.00', unit: 'CX', category: 'Analgésicos', stock: '50', manufacturer: 'EMS' },
            { code: '12', barcode: '7890000000002', name: 'Sem estoque', price: '9.90', stock: '0' },
          ],
          next_cursor: 'p2',
        };
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(corpo));
  });
  await new Promise<void>((ok) => servidor.listen(PORTA, ok));
  try {
    const { emp, chave } = await lojaFarmaerp();
    const filial = randomUUID();
    const configuracao = () => pedir('GET', '/pedidos/configuracao', { token: emp.adminToken });
    // Sem filial e endereço ainda não dá para ler.
    expect((await configuracao()).j.farmaerpDisponivel).toBe(false);
    expect((await pedir('PUT', '/entregas/farmaerp', { token: emp.adminToken, corpo: { filialId: filial, apiUrl: 'https://erp.exemplo.com.br', chamarAutomatico: true } })).status).toBe(200);
    await sql(`UPDATE integracoes_farmaerp SET api_url = $2 WHERE empresa_id = $1`, [emp.id, `http://localhost:${PORTA}`]);
    expect((await configuracao()).j).toMatchObject({ farmaerpDisponivel: true, fonte: 'CONSULTA' });
    await sql(`UPDATE empresas SET horario_funcionamento = $2 WHERE id = $1`, [emp.id, JSON.stringify(SEMPRE_ABERTA)]);

    const erros: string[] = [];
    page.on('pageerror', (x) => erros.push(x.message));
    page.on('console', (m) => m.type() === 'error' && !m.text().includes('400') && erros.push(`${m.text()} @ ${m.location().url}`));
    await page.setViewportSize({ width: 1400, height: 1000 });
    await entrar(page, emp.adminEmail, emp.adminSenha);
    await page.goto('/pedidos');
    await page.getByRole('tab', { name: 'Configuração' }).click();
    await page.getByLabel('Fonte dos produtos').selectOption('FARMAERP');
    await expect(page.getByTestId('fonte-farmaerp')).toBeVisible();
    await expect(page.getByLabel('Consulta', { exact: true })).toHaveCount(0);
    // Primeira leitura: 404, a rota ainda não existe lá.
    await page.getByRole('button', { name: 'Ler os produtos agora' }).click();
    await expect(page.getByText('O FarmaERP ainda não tem a rota de produtos')).toBeVisible();
    await page.getByRole('button', { name: 'Ler os produtos agora' }).click();
    await expect(page.getByText('Dipirona 500 mg')).toBeVisible();
    await expect(page.getByRole('cell', { name: '7890000000001' })).toBeVisible();
    await expect(page.getByTestId('vinculos-catalogo')).toContainText('0 vinculado, 0 não achado, 2 ainda não procurado, 0 sem código');
    // O que já foi achado no catálogo aparece como vinculado, sem nova busca.
    await sql(`INSERT INTO fotos_produto_tela (id, empresa_id, codigo, nome, categoria, verificado_em, dados_em) VALUES (gen_random_uuid(), $1, '7890000000001', 'Dipirona', 'Remédios', now(), now())`, [emp.id]);
    await page.getByRole('button', { name: 'Ler os produtos agora' }).click();
    await expect(page.getByTestId('vinculos-catalogo')).toContainText('1 vinculado, 0 não achado, 1 ainda não procurado');
    await expect(page.getByRole('row', { name: /7890000000001/ })).toContainText('Vinculado');
    await page.screenshot({ path: 'test-results/vinculo-catalogo.png' });
    await page.getByLabel('Receber pedidos pelo link').check();
    await page.getByLabel('Endereço para retirada').fill('Rua da Farmácia, 1');
    await page.getByRole('button', { name: 'Salvar' }).click();
    await expect(page.getByText('Configuração salva.')).toBeVisible();
    await expect(page.getByText('Produtos: FarmaERP (API)')).toBeVisible();

    const [c] = await sql(`SELECT fonte, consulta_id, quantidade_itens, itens, erro, codigo_link FROM configuracoes_pedidos WHERE empresa_id = $1`, [emp.id]);
    expect(c).toMatchObject({ fonte: 'FARMAERP', consulta_id: null, quantidade_itens: 2, erro: null });
    expect(c.itens.map((i: { codigo: string }) => i.codigo)).toEqual(['10', '11']);
    expect(c.itens[0]).toMatchObject({ precoCentavos: 1290, precoDeCentavos: 1500, estoque: 50, codigoBarras: '7890000000001' });

    // Cada página vai assinada como o webhook (corpo vazio) e segue o next_cursor.
    const lidas = pedidos.filter((p) => p.url.includes('/products'));
    expect(lidas.at(-2)!.url).toBe(`/integrations/flow/branches/${filial}/products?limit=1000`);
    expect(lidas.at(-1)!.url).toBe(`/integrations/flow/branches/${filial}/products?limit=1000&cursor=p2`);
    const momento = lidas.at(-1)!.cabecalhos['x-flow-timestamp'] as string;
    expect(lidas.at(-1)!.cabecalhos['x-flow-signature']).toBe(`sha256=${createHmac('sha256', chave).update(`${momento}.`).digest('hex')}`);

    // A loja pública mostra os produtos do FarmaERP.
    const catalogo = await pedir('GET', `/loja/${c.codigo_link}`);
    expect(catalogo.status, JSON.stringify(catalogo.j)).toBe(200);
    expect(JSON.stringify(catalogo.j)).toContain('Soro fisiológico');
    expect(erros).toEqual([]);
  } finally {
    servidor.close();
  }
});

test('Pedidos: a lista do FarmaERP é a fotografia da loja; falha mantém a anterior e o motivo aparece', async () => {
  test.setTimeout(90_000);
  type Resposta = { status: number; corpo: unknown } | ((url: string) => { status: number; corpo: unknown });
  let resposta: Resposta = { status: 200, corpo: { products: [], next_cursor: null } };
  const servidor: Server = createServer((req, res) => {
    const r = typeof resposta === 'function' ? resposta(req.url ?? '') : resposta;
    res.writeHead(r.status, { 'Content-Type': 'application/json' }).end(JSON.stringify(r.corpo));
  });
  await new Promise<void>((ok) => servidor.listen(PORTA, ok));
  try {
    const { emp } = await lojaFarmaerp();
    expect((await pedir('PUT', '/entregas/farmaerp', { token: emp.adminToken, corpo: { filialId: randomUUID(), apiUrl: 'https://erp.exemplo.com.br', chamarAutomatico: true } })).status).toBe(200);
    await sql(`UPDATE integracoes_farmaerp SET api_url = $2 WHERE empresa_id = $1`, [emp.id, `http://localhost:${PORTA}`]);
    await sql(`UPDATE empresas SET horario_funcionamento = $2 WHERE id = $1`, [emp.id, JSON.stringify(SEMPRE_ABERTA)]);
    const config = { colunaCodigo: 'codigo', colunaNome: 'nome', colunaPreco: 'preco', colunaPrecoDe: 'preco_de', colunaUnidade: 'unidade', colunaCategoria: 'categoria', colunaEstoque: 'estoque', colunaCodigoBarras: 'codigo_barras', comFotos: false, pedidoMinimoCentavos: null, modalidades: { ENTREGA: { ativa: true, precoCentavos: 500 }, AGENDADA: { ativa: false, precoCentavos: 0 }, EXPRESSA: { ativa: false, precoCentavos: 0 }, RETIRADA: { ativa: false, precoCentavos: 0 } }, mensagem: '', enderecoRetirada: '', agendamento: { dias: 3, duracaoMinutos: 120 }, impressoraFolhaId: null };
    await sql(`INSERT INTO configuracoes_pedidos (id, empresa_id, ativo, fonte, codigo_link, config, validade_minutos, atualizado_em) VALUES ($1, $2, true, 'FARMAERP', $3, $4, 120, now())`, [randomUUID(), emp.id, randomUUID().slice(0, 12), JSON.stringify(config)]);
    const atualizar = () => pedir('POST', '/pedidos/configuracao/atualizar', { token: emp.adminToken });
    const codigos = async () => ((await sql(`SELECT itens FROM configuracoes_pedidos WHERE empresa_id = $1`, [emp.id]))[0].itens as { codigo: string; categoria?: string }[]);

    // Duas páginas; opcionais ausentes; sem categoria vai para "Outros".
    resposta = (url) =>
      url.includes('cursor=')
        ? { status: 200, corpo: { products: [{ code: '3', name: 'Soro', price: '5.00', stock: '2' }], next_cursor: null } }
        : { status: 200, corpo: { products: [{ code: '1', name: 'Dipirona', price: '12.90', stock: '33', category: 'Medicamentos' }, { code: '2', name: 'Gaze', price: '3.50', stock: '-1' }], next_cursor: 'Mw' } };
    expect((await atualizar()).j).toMatchObject({ erro: null, quantidadeItens: 2 });
    expect(await codigos()).toEqual([expect.objectContaining({ codigo: '1', categoria: 'Medicamentos' }), expect.objectContaining({ codigo: '3', categoria: 'Outros' })]);

    // A segunda página falha: nada muda e o motivo fica na tela.
    resposta = (url) => (url.includes('cursor=') ? { status: 503, corpo: {} } : { status: 200, corpo: { products: [{ code: '1', name: 'Dipirona', price: '12.90', stock: '33' }], next_cursor: 'Mw' } });
    expect((await atualizar()).j.erro).toMatch(/fora do ar \(503\)/);
    expect((await codigos()).map((i) => i.codigo)).toEqual(['1', '3']);

    // O produto que deixou de vir sai da loja.
    resposta = { status: 200, corpo: { products: [{ code: '1', name: 'Dipirona', price: '11.90', stock: '30' }], next_cursor: null } };
    expect((await atualizar()).j).toMatchObject({ erro: null, quantidadeItens: 1 });
    expect((await codigos()).map((i) => i.codigo)).toEqual(['1']);

    // Mais de 20.000 produtos: o que tem estoque na última página entra na loja.
    const paginaGrande = (url: string, ultima: number) => {
      const n = Number(/cursor=c([0-9]+)/.exec(url)?.[1] ?? 0);
      const products = Array.from({ length: 1000 }, (_, i) => ({ code: String(n * 1000 + i + 1), name: `Produto ${n * 1000 + i + 1}`, price: '1.00', stock: n === ultima && i === 999 ? '4' : '0' }));
      return { status: 200, corpo: { products, next_cursor: n < ultima ? `c${n + 1}` : null } };
    };
    resposta = (url) => paginaGrande(url, 24);
    expect((await atualizar()).j).toMatchObject({ erro: null, quantidadeItens: 1 });
    expect((await codigos()).map((i) => i.codigo)).toEqual(['25000']);
    // Acima do máximo: nada é cortado em silêncio, o motivo aparece e a lista anterior fica.
    resposta = (url) => paginaGrande(url, 200);
    expect((await atualizar()).j.erro).toMatch(/passou de 100.000 produtos/);
    expect((await codigos()).map((i) => i.codigo)).toEqual(['25000']);
    resposta = { status: 200, corpo: { products: [{ code: '1', name: 'Dipirona', price: '11.90', stock: '30' }], next_cursor: null } };
    expect((await atualizar()).j).toMatchObject({ erro: null, quantidadeItens: 1 });

    // Assinatura recusada e filial desconhecida: a frase de cada um, e a lista continua.
    resposta = { status: 401, corpo: { code: 'FA674' } };
    expect((await atualizar()).j.erro).toMatch(/recusou a assinatura do Flow \(FA674\)/);
    // Endereço do site no lugar do da API: o Flow não segue o redirecionamento e explica.
    resposta = { status: 307, corpo: {} };
    expect((await atualizar()).j.erro).toMatch(/^O endereço da API do FarmaERP redireciona \(307\): confira se é o endereço da API/);
    resposta = { status: 404, corpo: { code: 'FA006' } };
    expect((await atualizar()).j.erro).toMatch(/não conhece esta filial \(FA006\)/);
    expect((await codigos()).map((i) => i.codigo)).toEqual(['1']);
  } finally {
    servidor.close();
  }
});

test('FarmaERP versão 2: andamento da venda (accepted, finished) e taxa de entrega', async () => {
  test.setTimeout(90_000);
  const { emp, C, chave } = await lojaFarmaerp();
  await sql(`UPDATE integracoes_farmaerp SET chamar_automatico = false WHERE empresa_id = $1`, [emp.id]);
  await enderecoConhecido('Rua das Acacias, 20 - Centro', deslocar(C, 1500));
  await enderecoConhecido('Rua Que Nao Existe, 1 - Lugar Nenhum', null);
  const id = (await erp('/deliveries', { chave, metodo: 'POST', corpo: entrega('Rua das Acacias, 20 - Centro') })).j.id as string;
  const status = (codigo: string, corpo: unknown, k = chave) => erp(`/deliveries/${codigo}/status`, { chave: k, metodo: 'POST', corpo });
  const linha = async () => (await sql(`SELECT nota_autorizada_em, baixada_em FROM pedidos_erp_entrega WHERE empresa_id = $1 AND codigo = $2`, [emp.id, id]))[0];

  // Chave errada, entrega desconhecida e corpo fora do formato.
  expect((await status(id, { status: 'accepted', at: new Date().toISOString() }, 'flw_' + 'x'.repeat(30))).status).toBe(401);
  expect(await status('FE-999999', { status: 'accepted', at: new Date().toISOString() })).toEqual({ status: 404, j: { code: 'NOT_FOUND' } });
  expect(await status(id, { status: 'delivered', at: new Date().toISOString() })).toEqual({ status: 422, j: { code: 'INVALID_STATUS' } });

  // finished sem accepted antes; o repetido também dá 200 e accepted depois não muda nada.
  const baixa = '2026-11-29T14:05:00.000Z';
  expect(await status(id, { status: 'finished', at: baixa })).toEqual({ status: 200, j: {} });
  expect(await status(id, { status: 'finished', at: new Date().toISOString() })).toEqual({ status: 200, j: {} });
  expect(await status(id, { status: 'accepted', at: new Date().toISOString() })).toEqual({ status: 200, j: {} });
  expect(await linha()).toEqual({ nota_autorizada_em: null, baixada_em: new Date(baixa) });

  // Outra entrega: accepted e repetido.
  const outra = (await erp('/deliveries', { chave, metodo: 'POST', corpo: entrega('Rua das Acacias, 20 - Centro') })).j.id as string;
  expect((await status(outra, { status: 'accepted', at: baixa })).status).toBe(200);
  expect((await status(outra, { status: 'accepted', at: baixa })).status).toBe(200);
  expect((await sql(`SELECT nota_autorizada_em FROM pedidos_erp_entrega WHERE empresa_id = $1 AND codigo = $2`, [emp.id, outra]))[0].nota_autorizada_em).toEqual(new Date(baixa));

  // Criação na versão 2: o pagamento em palavras e a agendada com a coleta marcada.
  const v2 = await erp('/deliveries', {
    chave,
    metodo: 'POST',
    corpo: entrega('Rua das Acacias, 20 - Centro', {
      reference: 'Portão azul',
      mode: 'express',
      fee: '7.50',
      paid: false,
      amount_to_collect: '65.30',
      payment: { on_delivery: true, methods: [{ method: 'cash', amount: '35.30' }, { method: 'credit_card', amount: '30.00' }], change_for: '50.00', change_out: '14.70' },
      algo_novo: { ignorado: true },
    }),
  });
  expect(v2.status).toBe(201);
  const painel = (await pedir('GET', '/entregas/pedidos-erp', { token: emp.adminToken })).j;
  const lv2 = painel.pedidos.find((p: { codigo: string }) => p.codigo === v2.j.id);
  expect(lv2.observacao).toBe('Entrega expressa. O cliente vai pagar R$ 35,30 em dinheiro e R$ 30,00 no cartão de crédito. Leve R$ 14,70 de troco (troco para R$ 50,00). Referência: Portão azul. Interfone quebrado');
  expect(lv2.farmaerp).toMatchObject({ modo: 'express', taxaCentavos: 750, referencia: 'Portão azul' });
  expect(await erp('/deliveries', { chave, metodo: 'POST', corpo: entrega('Rua das Acacias, 20 - Centro', { mode: 'scheduled' }) })).toEqual({ status: 422, j: { code: 'INVALID_SCHEDULED_FOR' } });
  await sql(`UPDATE integracoes_farmaerp SET chamar_automatico = true WHERE empresa_id = $1`, [emp.id]);
  const quando = new Date(Date.now() + 3 * 3_600_000);
  quando.setSeconds(0, 0);
  const agendada = (await erp('/deliveries', { chave, metodo: 'POST', corpo: entrega('Rua das Acacias, 20 - Centro', { mode: 'scheduled', scheduled_for: quando.toISOString() }) })).j.id as string;
  await expect.poll(async () => (await linhaDaEntrega(emp.id, agendada))?.chamada_id ?? null, { timeout: 30_000 }).not.toBeNull();
  const chamadaAgendada = (await pedir('GET', `/entregas/chamadas/${(await linhaDaEntrega(emp.id, agendada)).chamada_id}`, { token: emp.adminToken })).j;
  expect(new Date(chamadaAgendada.agendadaPara).getTime()).toBe(quando.getTime() - 30 * 60_000);
  await sql(`UPDATE integracoes_farmaerp SET chamar_automatico = false WHERE empresa_id = $1`, [emp.id]);

  // Taxa: sem configuração da loja, a taxa de uma Entrega da base até o endereço.
  const taxa = (corpo: Record<string, unknown>) => erp('/delivery-fee', { chave, metodo: 'POST', corpo: { total: '57.80', payment_type: 'cash', mode: 'normal', address: 'Rua das Acacias, 20 - Centro', scheduled_for: null, ...corpo } });
  const pelaDistancia = await taxa({});
  expect(pelaDistancia.status).toBe(200);
  expect(pelaDistancia.j.fee).toMatch(/^\d+\.\d{2}$/);
  expect(Number(pelaDistancia.j.fee)).toBeGreaterThan(0);
  expect((await taxa({ payment_type: 'term' })).j).toEqual(pelaDistancia.j);
  expect(await taxa({ address: 'Rua Que Nao Existe, 1 - Lugar Nenhum' })).toEqual({ status: 422, j: { code: 'FEE_UNAVAILABLE' } });
  expect(await taxa({ total: '57,80' })).toEqual({ status: 422, j: { code: 'INVALID_TOTAL' } });
  expect(await taxa({ mode: 'scheduled' })).toEqual({ status: 422, j: { code: 'INVALID_SCHEDULED_FOR' } });
  expect(await taxa({ payment_type: 'boleto' })).toEqual({ status: 422, j: { code: 'INVALID_PAYMENT_TYPE' } });

  // Com a loja configurada: cada modo é uma forma de entrega; a desligada cai na distância.
  const modalidades = { ENTREGA: { ativa: true, precoCentavos: 500 }, EXPRESSA: { ativa: true, precoCentavos: 900 }, AGENDADA: { ativa: false, precoCentavos: 0 }, RETIRADA: { ativa: false, precoCentavos: 0 } };
  const config = { colunaCodigo: 'codigo', colunaNome: 'nome', colunaPreco: 'preco', comFotos: false, modalidades, mensagem: '', enderecoRetirada: '', agendamento: { dias: 3, duracaoMinutos: 120 }, impressoraFolhaId: null, taxaPorDistancia: { ativa: false, semPontoCentavos: 0 } };
  await sql(`INSERT INTO configuracoes_pedidos (id, empresa_id, ativo, codigo_link, config, atualizado_em) VALUES ($1, $2, false, $3, $4, now())`, [randomUUID(), emp.id, randomUUID().slice(0, 12), JSON.stringify(config)]);
  expect((await taxa({ mode: 'normal' })).j).toEqual({ fee: '5.00' });
  expect((await taxa({ mode: 'express', payment_type: 'term' })).j).toEqual({ fee: '9.00' });
  expect((await taxa({ mode: 'scheduled', scheduled_for: '2026-12-01T10:00:00-03:00' })).j).toEqual(pelaDistancia.j);
  // Pela distância: a taxa até o endereço + o valor da forma; sem achar o endereço, o "sem ponto".
  await sql(`UPDATE configuracoes_pedidos SET config = $2 WHERE empresa_id = $1`, [emp.id, JSON.stringify({ ...config, taxaPorDistancia: { ativa: true, semPontoCentavos: 1200 } })]);
  const soma = (Math.round(Number(pelaDistancia.j.fee) * 100) + 900) / 100;
  expect((await taxa({ mode: 'express' })).j).toEqual({ fee: soma.toFixed(2) });
  expect((await taxa({ mode: 'normal', address: 'Rua Que Nao Existe, 1 - Lugar Nenhum' })).j).toEqual({ fee: '17.00' });
});

async function entrar(page: Page, email: string, senha: string) {
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': ip() });
  await page.goto('/');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha').fill(senha);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('link', { name: 'Minha conta' }).first()).toBeVisible();
}

test('Pedidos no caixa do FarmaERP: a loja aceita e altera no Flow; depois de descer, o caixa troca e conclui e a loja só acompanha', async ({ page }) => {
  test.setTimeout(120_000);
  const { emp, chave, C } = await lojaFarmaerp();
  const loja = await lojaDePedidos(emp);
  const antigo = await novoPedido(loja, emp.id);
  expect((await erp('/orders?status=pending', { chave })).status).toBe(200);
  await new Promise((r) => setTimeout(r, 50));
  const meio = await novoPedido(loja, emp.id);
  const obter = async (id: string) => (await pedir('GET', `/pedidos/${id}`, { token: emp.adminToken })).j;
  const andamento = (numero: number, corpo: unknown) => erp(`/orders/${numero}/status`, { chave, metodo: 'POST', corpo });
  const agora = () => new Date().toISOString();
  const desde = async () => (await sql(`SELECT pedidos_andamento_desde FROM integracoes_farmaerp WHERE empresa_id = $1`, [emp.id]))[0].pedidos_andamento_desde;

  // Enquanto o caixa não manda andamento, a loja trata os pedidos como sempre; corpo errado não liga nada.
  expect((await obter(meio.id)).noCaixa).toBe(false);
  expect(await andamento(meio.numero, { status: 'sold', at: agora() })).toEqual({ status: 422, j: { code: 'INVALID_STATUS' } });
  expect(await desde()).toBeNull();
  // O primeiro andamento liga o modo, mas o pedido que já estava no meio do caminho segue com a loja.
  expect((await andamento(meio.numero, { status: 'accepted', at: agora() })).status).toBe(200);
  expect(await desde()).not.toBeNull();
  expect(await obter(meio.id)).toMatchObject({ situacao: 'EM_SEPARACAO', noCaixa: false });
  await new Promise((r) => setTimeout(r, 50));
  const p1 = await novoPedido(loja, emp.id);
  const p2 = await novoPedido(loja, emp.id);
  const pendentes = async () => (await erp('/orders?status=pending', { chave })).j.orders.map((o: { id: string }) => o.id);

  // Recebido: a loja trata no Flow e nada desce. A alteração espera o cliente antes de aceitar.
  expect(await obter(p1.id)).toMatchObject({ situacao: 'NOVO', noCaixa: false });
  expect(await pendentes()).not.toContain(String(p1.numero));
  const proposta = { itens: [{ codigo: '10', quantidade: 2 }], modalidade: 'ENTREGA', taxaCentavos: 500, descontoCentavos: 0, agendamento: null, mensagem: 'Só temos a caixa com 2.' };
  expect((await pedir('POST', `/pedidos/${p1.id}/proposta`, { token: emp.adminToken, corpo: proposta })).status).toBeLessThan(300);
  const aceitar = (id: string) => pedir('POST', `/pedidos/${id}/situacao`, { token: emp.adminToken, corpo: { situacao: 'EM_SEPARACAO' } });
  expect((await aceitar(p1.id)).status).toBe(400);
  const comProposta = await obter(p1.id);
  expect((await pedir('POST', `/loja/pedido/${comProposta.codigoAcompanhamento}/resposta`, { corpo: { versao: comProposta.proposta.versao, aceita: true }, ip: ip() })).status).toBeLessThan(300);
  expect(await pendentes()).not.toContain(String(p1.numero));
  // Resolvido e aceito: desce com a alteração e o Flow chama o entregador (o FarmaERP não manda a entrega de pedido do Flow).
  expect((await pedir('PUT', '/entregas/config', { token: emp.adminToken, corpo: { base: { ...C, endereco: 'Rua da Farmácia, 1' }, raioAtendimentoKm: 10, chamarAoAceitarPedido: true } })).status).toBe(200);
  await sql(`UPDATE pedidos SET endereco = endereco || $2::jsonb WHERE id = $1`, [p1.id, JSON.stringify({ localizacao: { latitude: Number((C.lat + 0.01).toFixed(6)), longitude: Number(C.lon.toFixed(6)), precisaoMetros: 10 } })]);
  expect((await aceitar(p1.id)).status).toBeLessThan(300);
  expect((await aceitar(p2.id)).status).toBeLessThan(300);
  const descidos = (await erp('/orders?status=pending', { chave })).j.orders;
  expect(descidos.find((o: { id: string }) => o.id === String(p1.numero)).items).toEqual([expect.objectContaining({ product_code: '10', quantity: '2' })]);
  expect(descidos.map((o: { id: string }) => o.id)).toContain(String(p2.numero));
  expect((await erp(`/orders/${p1.numero}/ack`, { chave, metodo: 'POST', corpo: { quote_code: 'F000200', result: 'created' } })).status).toBe(200);
  expect((await erp(`/orders/${p2.numero}/ack`, { chave, metodo: 'POST', corpo: { quote_code: null, result: 'rejected' } })).status).toBe(200);

  // Fora do formato e pedido que não desceu.
  expect(await andamento(p1.numero, { status: 'accepted', at: agora(), items: [{ name: 'Sem código', quantity: '1', unit_price: '1.00' }] })).toEqual({ status: 422, j: { code: 'INVALID_ITEMS' } });
  expect(await andamento(antigo.numero, { status: 'accepted', at: agora() })).toEqual({ status: 404, j: { code: 'NOT_FOUND' } });
  expect(await andamento(999999, { status: 'accepted', at: agora() })).toEqual({ status: 404, j: { code: 'NOT_FOUND' } });

  // Desceu: a loja passa a só acompanhar; o accepted do caixa repete o que já está e não muda nada.
  expect(await andamento(p1.numero, { status: 'accepted', at: agora() })).toEqual({ status: 200, j: {} });
  let p = await obter(p1.id);
  expect(p).toMatchObject({ situacao: 'EM_SEPARACAO', noCaixa: true });
  expect(p.historico.slice(-2).map((h: { texto: string }) => h.texto)).toEqual(['Aceito', expect.stringMatching(/^Entregador chamado automaticamente \(chamada nº \d+\)$/)]);
  expect((await pedir('GET', '/pedidos', { token: emp.adminToken })).j.find((x: { id: string }) => x.id === p1.id).noCaixa).toBe(true);
  const recusa = await pedir('POST', `/pedidos/${p1.id}/situacao`, { token: emp.adminToken, corpo: { situacao: 'PRONTO' } });
  expect(recusa.status).toBe(400);
  expect(recusa.j.message).toMatch(/caixa do FarmaERP/);
  // A entrega continua com o Flow: a chamada aberta ao aceitar segue ligada ao pedido.
  const chamadas = (await pedir('GET', `/entregas/chamadas?pedidoId=${p1.id}`, { token: emp.adminToken })).j;
  expect(chamadas.map((x: { situacao: string }) => x.situacao)).toEqual(['ABERTA']);
  expect((await pedir('GET', `/entregas/pedidos/${p1.id}/rascunho`, { token: emp.adminToken })).j.chamadaAtiva).toBeTruthy();
  // Antes da janela e recusado pelo FarmaERP: seguem com a loja.
  expect((await obter(antigo.id)).noCaixa).toBe(false);
  expect((await obter(p2.id)).noCaixa).toBe(false);
  expect((await pedir('POST', `/pedidos/${p2.id}/situacao`, { token: emp.adminToken, corpo: { situacao: 'CANCELADO', motivo: 'Recusado no caixa' } })).status).toBeLessThan(300);

  // Troca no caixa: os itens e valores de agora substituem os do pedido.
  const itens = [
    { product_code: '10', barcode: '7890000000001', name: 'Dipirona 500 mg', quantity: '2', unit_price: '11.90' },
    { product_code: '20', barcode: null, name: 'Novalgina 1 g', quantity: '1', unit_price: '15.00' },
  ];
  expect((await andamento(p1.numero, { status: 'accepted', at: agora(), items: itens, delivery_fee: '7.00' })).status).toBe(200);
  p = await obter(p1.id);
  expect(p.totalCentavos).toBe(2 * 1190 + 1500 + 700);
  expect(p.itens.map((i: { codigo: string; quantidade: number }) => [i.codigo, i.quantidade])).toEqual([['10', 2], ['20', 1]]);
  expect(p.historico.at(-1).texto).toBe('Alterado no caixa: preço de Dipirona 500 mg: R$ 12,90 → R$ 11,90; incluiu Novalgina 1 g (1); taxa de entrega: R$ 5,00 → R$ 7,00');
  // Repetido não muda nada; atrasado (accepted depois de ready) também não.
  const eventos = p.historico.length;
  expect((await andamento(p1.numero, { status: 'accepted', at: agora(), items: itens, delivery_fee: '7.00' })).status).toBe(200);
  expect((await obter(p1.id)).historico).toHaveLength(eventos);
  expect((await andamento(p1.numero, { status: 'ready', at: agora() })).status).toBe(200);
  expect((await andamento(p1.numero, { status: 'accepted', at: agora() })).status).toBe(200);
  expect((await obter(p1.id)).situacao).toBe('PRONTO');

  // O cliente vê o andamento e a troca pelo link.
  const acompanhar = await pedir('GET', `/loja/pedido/${p.codigoAcompanhamento}`);
  expect(acompanhar.j).toMatchObject({ situacao: 'PRONTO', totais: { totalCentavos: 4580, taxaCentavos: 700 } });
  expect(acompanhar.j.itens).toHaveLength(2);

  // Tela: aviso e nenhum botão de mexer.
  await page.setViewportSize({ width: 1400, height: 1000 });
  await entrar(page, emp.adminEmail, emp.adminSenha);
  await page.getByRole('link', { name: 'Pedidos' }).click();
  await page.getByTestId('linha-pedido').filter({ hasText: `nº ${p1.numero}` }).click();
  const detalhe = page.getByTestId('detalhe-pedido');
  await expect(detalhe.getByTestId('pedido-no-caixa')).toBeVisible();
  await expect(detalhe.getByRole('button', { name: 'Cancelar' })).toHaveCount(0);
  await expect(detalhe.getByRole('button', { name: 'Propor alteração' })).toHaveCount(0);
  await expect(detalhe.getByRole('cell', { name: 'Novalgina 1 g' })).toBeVisible();

  // Concluído no caixa; o cancelamento que chega depois é ignorado.
  expect((await andamento(p1.numero, { status: 'completed', at: agora() })).status).toBe(200);
  expect((await andamento(p1.numero, { status: 'cancelled', at: agora(), reason: 'tarde demais' })).status).toBe(200);
  expect((await obter(p1.id)).situacao).toBe('CONCLUIDO');
});

test('Conexão com a API do FarmaERP: avulsa, posts e telas buscam os produtos da filial; a lista do dia fica de fora', async ({ page }) => {
  test.setTimeout(120_000);
  const lidas: string[] = [];
  const servidor: Server = createServer((req, res) => {
    if (!req.url?.includes('/products')) return void res.writeHead(200).end('ok');
    lidas.push(req.url);
    const corpo = {
      products: [
        { code: '10', barcode: '7890000000001', name: 'Dipirona 500 mg', price: '12.90', list_price: '15.00', unit: 'CX', category: 'Analgésicos', stock: '50' },
        { code: '11', barcode: '7891000100103', name: 'Soro fisiológico', price: 7.5, unit: 'FR', category: 'Higiene', stock: '0' },
        { code: '12', barcode: '7890000000002', name: 'Gaze estéril', price: '3.50', category: 'Higiene', stock: '8' },
      ],
      next_cursor: null,
    };
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(corpo));
  });
  await new Promise<void>((ok) => servidor.listen(PORTA, ok));
  try {
    const { emp } = await lojaFarmaerp();
    const t = emp.adminToken;
    const filialId = randomUUID();
    expect((await pedir('PUT', '/entregas/farmaerp', { token: t, corpo: { filialId, apiUrl: 'https://erp.exemplo.com.br', chamarAutomatico: true } })).status).toBe(200);
    await sql(`UPDATE integracoes_farmaerp SET api_url = $2 WHERE empresa_id = $1`, [emp.id, `http://localhost:${PORTA}`]);

    // Conexão sem agente, uma por empresa; testar lê na hora.
    const conexao = await pedir('POST', '/conexoes', { token: t, corpo: { nome: 'FarmaERP', tipo: 'FARMAERP' } });
    expect(conexao.status, JSON.stringify(conexao.j)).toBe(201);
    expect(conexao.j).toMatchObject({ tipo: 'FARMAERP', agenteId: null });
    expect((await pedir('POST', '/conexoes', { token: t, corpo: { nome: 'Outra', tipo: 'FARMAERP' } })).status).toBe(409);
    const teste = await pedir('POST', `/conexoes/${conexao.j.id}/testar`, { token: t });
    expect(teste.j.versaoServidor).toMatch(/3 produto/);

    // Lista do dia recusada; busca de produto salva com as colunas fixas, sem precisar do FarmaERP.
    const lista = await pedir('POST', '/consultas', { token: t, corpo: { conexaoId: conexao.j.id, arquivo: 'produtos', nome: 'Lista FarmaERP', finalidade: 'LISTA_DIARIA' } });
    expect(lista.status).toBe(400);
    expect(lista.j.message).toMatch(/lista do dia/);
    const busca = await pedir('POST', '/consultas', { token: t, corpo: { conexaoId: conexao.j.id, arquivo: 'produtos', nome: 'Produtos FarmaERP', finalidade: 'BUSCA_PRODUTO' } });
    expect(busca.status, JSON.stringify(busca.j)).toBe(201);
    expect(busca.j.consulta).toMatchObject({ arquivo: 'produtos', sql: '', filtroFarmaerp: null, camposDesatualizados: false });
    expect(busca.j.consulta.campos.map((c: { nome: string }) => c.nome)).toEqual(['codigo', 'codigo_barras', 'codigo_interno', 'nome', 'preco', 'preco_de', 'unidade', 'categoria', 'estoque', 'fabricante', 'principio_ativo']);

    // Ofertas: só a promoção, para a tela.
    const ofertas = await pedir('POST', '/consultas', { token: t, corpo: { conexaoId: conexao.j.id, arquivo: 'produtos', nome: 'Ofertas FarmaERP', finalidade: 'OUTRA', filtroFarmaerp: { promocao: true } } });
    expect(ofertas.j.consulta.filtroFarmaerp).toEqual({ promocao: true });
    expect((await pedir('POST', '/consultas', { token: t, corpo: { conexaoId: conexao.j.id, arquivo: 'produtos', nome: 'Ruim', filtroFarmaerp: { codigos: 'x' } } })).status).toBe(400);

    // Modelo: na lista do dia, não; para a avulsa, sim.
    const layout = { larguraMm: 60, alturaMm: 30, colunas: 1, espacamentoHorizontalMm: 0, espacamentoVerticalMm: 0, margens: { superior: 0, inferior: 0, esquerda: 0, direita: 0 }, papel: { tipo: 'rolo' }, elementos: [] };
    expect((await pedir('POST', '/modelos', { token: t, corpo: { nome: 'Gôndola lista', layout, consultaId: busca.j.consulta.id, naListaDiaria: true } })).j.message).toMatch(/lista do dia/);
    const modelo = await pedir('POST', '/modelos', { token: t, corpo: { nome: 'Gôndola', layout, consultaId: busca.j.consulta.id } });
    expect(modelo.status, JSON.stringify(modelo.j)).toBe(201);
    expect((await pedir('PATCH', `/modelos/${modelo.j.id}`, { token: t, corpo: { naListaDiaria: true } })).status).toBe(400);

    // Avulsa: pelo código de barras e por parte do nome, estoque zerado inclusive.
    const avulsa = await pedir('GET', '/avulsa/modelos', { token: t });
    expect(avulsa.j.find((m: { id: string }) => m.id === modelo.j.id).parametros).toEqual(['busca']);
    const porCodigo = await pedir('POST', '/avulsa/buscar', { token: t, corpo: { modeloId: modelo.j.id, parametros: { busca: '7891000100103' } } });
    expect(porCodigo.status, JSON.stringify(porCodigo.j)).toBe(200);
    expect(porCodigo.j.registros).toEqual([expect.objectContaining({ codigo: '7891000100103', codigo_interno: '11', nome: 'Soro fisiológico', preco: 7.5, estoque: 0 })]);
    const porNome = await pedir('POST', '/avulsa/buscar', { token: t, corpo: { modeloId: modelo.j.id, parametros: { busca: 'gaze' } } });
    expect(porNome.j.registros.map((r: { nome: string }) => r.nome)).toEqual(['Gaze estéril']);

    // Posts: a mesma consulta acha o produto com nome e preço.
    const post = await pedir('POST', '/posts/produtos/busca', { token: t, corpo: { consultaId: busca.j.consulta.id, termo: 'dipirona' } });
    expect(post.status, JSON.stringify(post.j)).toBeLessThan(300);
    expect(post.j.produtos).toEqual([expect.objectContaining({ codigo: '7890000000001', descricao: 'Dipirona 500 mg' })]);

    // Telas: a consulta das ofertas traz só a promoção, com o preço "de".
    const previa = await pedir('POST', '/telas/conteudos/previa', { token: t, corpo: { consultaId: ofertas.j.consulta.id, colunaNome: 'nome', colunaPreco: 'preco', colunaPrecoDe: 'preco_de' } });
    expect(previa.status, JSON.stringify(previa.j)).toBeLessThan(300);
    expect(previa.j.itens).toEqual([expect.objectContaining({ nome: 'Dipirona 500 mg' })]);
    expect(previa.j.itens[0].precoDe).toBeTruthy();

    // A lista fica guardada por 5 minutos: o testar leu uma vez, e as buscas usaram a guardada.
    expect(lidas.filter((u) => u.includes(filialId))).toHaveLength(1);

    // Site: a conexão aparece sem agente, e o editor mostra e grava o filtro.
    const erros: string[] = [];
    page.on('pageerror', (x) => erros.push(x.message));
    page.on('console', (m) => m.type() === 'error' && erros.push(`${m.text()} @ ${m.location().url}`));
    await page.setViewportSize({ width: 1400, height: 1000 });
    await entrar(page, emp.adminEmail, emp.adminSenha);
    await page.goto('/bancos');
    await expect(page.getByRole('row', { name: /FarmaERP/ })).toContainText('Não usa');
    await page.goto(`/consultas/${ofertas.j.consulta.id}`);
    await expect(page.getByTestId('consulta-farmaerp')).toBeVisible();
    await expect(page.getByLabel(/Só em promoção/)).toBeChecked();
    await page.getByTestId('filtro-farmaerp-codigos').fill('12\n10');
    await page.getByLabel(/Só em promoção/).uncheck();
    await page.getByRole('button', { name: 'Testar' }).click();
    await expect(page.getByRole('cell', { name: 'Gaze estéril' })).toBeVisible();
    await page.getByRole('button', { name: 'Salvar' }).click();
    await expect.poll(async () => (await sql(`SELECT filtro_farmaerp FROM consultas_sql WHERE id = $1`, [ofertas.j.consulta.id]))[0].filtro_farmaerp).toEqual({ codigos: ['12', '10'] });

    // Outra filial, tudo pelo site: sem agente, cria a conexão e a consulta já com o FarmaERP escolhido.
    const outra = await lojaFarmaerp();
    expect((await pedir('PUT', '/entregas/farmaerp', { token: outra.emp.adminToken, corpo: { filialId: randomUUID(), apiUrl: 'https://erp.exemplo.com.br', chamarAutomatico: true } })).status).toBe(200);
    await sql(`UPDATE integracoes_farmaerp SET api_url = $2 WHERE empresa_id = $1`, [outra.emp.id, `http://localhost:${PORTA}`]);
    await page.context().clearCookies();
    await page.goto('/');
    await page.evaluate(() => { localStorage.clear(); localStorage.setItem('flow.menu-travado', '1'); });
    await entrar(page, outra.emp.adminEmail, outra.emp.adminSenha);
    expect(erros.filter((x) => !x.includes('401'))).toEqual([]);
    erros.length = 0; // os 401 são da sessão anterior, encerrada na troca de usuário
    await page.goto('/bancos');
    await page.getByRole('button', { name: 'Nova conexão' }).click();
    await page.getByLabel('Nome').fill('Filial FarmaERP');
    await page.getByLabel('Tipo').selectOption('FARMAERP');
    await expect(page.getByTestId('conexao-farmaerp-ajuda')).toBeVisible();
    await expect(page.getByLabel('Agente')).toHaveCount(0);
    await page.getByRole('dialog').getByRole('button', { name: 'Salvar' }).click();
    await expect(page.getByRole('row', { name: /Filial FarmaERP/ })).toContainText('Não usa');
    await page.goto('/consultas/nova');
    await expect(page.getByTestId('consulta-farmaerp')).toBeVisible();
    await page.getByLabel('Nome', { exact: true }).fill('Produtos da filial');
    await page.getByRole('button', { name: 'Testar' }).click();
    await expect(page.getByRole('cell', { name: 'Dipirona 500 mg' })).toBeVisible();
    await page.getByRole('button', { name: 'Salvar' }).click();
    await expect.poll(async () => (await sql(`SELECT finalidade, arquivo FROM consultas_sql WHERE empresa_id = $1`, [outra.emp.id]))[0]).toEqual({ finalidade: 'BUSCA_PRODUTO', arquivo: 'produtos' });
    expect(erros).toEqual([]);
  } finally {
    await new Promise((ok) => servidor.close(ok));
  }
});

test('Loja com o FarmaERP: CPF obrigatório e busca do cadastro, que nunca impede o pedido', async ({ page }) => {
  test.setTimeout(120_000);
  const buscas: string[] = [];
  let fora = false;
  const servidor: Server = createServer((req, res) => {
    let corpo = '';
    req.on('data', (p) => (corpo += p));
    req.on('end', () => {
      if (!req.url?.endsWith('/customers/lookup')) return void res.writeHead(200).end('ok');
      buscas.push(corpo);
      if (fora) return void res.writeHead(500).end();
      // O FarmaERP devolve também nome, telefones e endereços: só os endereços podem chegar à página.
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
        customer: {
          code: 'C77', name: 'Ana do Cadastro', email: 'ana@exemplo.com.br', phones: [{ number: '41999990000' }],
          addresses: [
            { label: 'home', postal_code: '80000000', street: 'Rua Exemplo', number: '50', district: 'Centro', city: 'Curitiba', state: 'PR' },
            { label: 'work', postal_code: '82115000', street: 'Avenida Fredolin Wolf', number: null, complement: 'Sala 2', district: 'Pilarzinho', city: 'Curitiba', state: 'PR' },
          ],
        },
      }));
    });
  });
  await new Promise<void>((ok) => servidor.listen(PORTA, ok));
  try {
    const { emp } = await lojaFarmaerp();
    expect((await pedir('PUT', '/entregas/farmaerp', { token: emp.adminToken, corpo: { filialId: randomUUID(), apiUrl: 'https://erp.exemplo.com.br', chamarAutomatico: false } })).status).toBe(200);
    await sql(`UPDATE integracoes_farmaerp SET api_url = $2 WHERE empresa_id = $1`, [emp.id, `http://localhost:${PORTA}`]);
    const loja = await lojaDePedidos(emp);
    expect((await pedir('GET', `/loja/${loja}`)).j.pedeCpf).toBe(true);
    // Página aberta antes da mudança (sem o campo): a API recusa com o recado.
    const semCpf = await pedir('POST', `/loja/${loja}/pedidos`, { corpo: { itens: [{ codigo: '10', quantidade: 1, precoCentavos: 1290 }], nome: 'Ana', telefone: '41988880000', modalidade: 'RETIRADA', endereco: null, agendamento: null, pagamento: 'PIX', trocoParaCentavos: null, observacao: '' }, ip: ip() });
    expect(semCpf.status).toBe(400);
    expect(semCpf.j.message).toMatch(/Informe o seu CPF/);

    await page.goto(`/loja/${loja}`);
    await page.getByRole('button', { name: 'Adicionar Dipirona 500 mg' }).click();
    await page.getByRole('button', { name: 'Ver carrinho' }).click();
    await page.getByRole('button', { name: 'Continuar', exact: true }).click();
    await page.getByLabel('Nome').fill('Ana Souza');
    await page.getByLabel('Celular (WhatsApp)').fill('41988880000');
    await expect(page.getByText('Informe o seu CPF.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Continuar', exact: true })).toBeDisabled();
    await page.getByTestId('loja-cpf').fill('11111111111');
    await expect(page.getByTestId('loja-cpf')).toHaveValue('111.111.111-11');
    await expect(page.getByText('CPF inválido. Confira os números.')).toBeVisible();
    await page.getByTestId('loja-cpf').fill('52998224725');
    // Com o CPF, a entrega mostra os endereços do cadastro para escolher.
    await page.getByRole('button', { name: 'Continuar', exact: true }).click();
    const cadastro = page.getByTestId('loja-endereco-cadastro');
    await expect(cadastro).toHaveCount(2);
    await expect(cadastro.nth(1)).toContainText('Avenida Fredolin Wolf, s/n, Sala 2 - Pilarzinho - Curitiba/PR, CEP 82115-000');
    // Primeira entrega nele: abre o mapa para confirmar o pino.
    await enderecoConhecido('Avenida Fredolin Wolf, , Curitiba, PR', { lat: -25.38, lon: -49.29 });
    await page.route('**/tile.openstreetmap.org/**', (r) => r.abort());
    await cadastro.nth(1).click();
    await expect(page.getByTestId('mapa-pino')).toBeVisible();
    await page.getByRole('button', { name: 'Outro endereço' }).click();
    await page.getByTestId('loja-endereco-novo').click();
    await expect(page.getByLabel('Rua')).toHaveValue('');
    await page.getByRole('button', { name: 'Outro endereço' }).click();
    const pagina = await page.content();
    for (const segredo of ['Ana do Cadastro', 'ana@exemplo.com.br', '41999990000', 'C77']) expect(pagina).not.toContain(segredo);
    // CPF inválido ou que não é cliente: a mesma resposta vazia.
    expect((await pedir('POST', `/loja/${loja}/cliente/enderecos`, { corpo: { cpf: '111.111.111-11' }, ip: ip() })).j).toEqual({ enderecos: [] });
    await page.getByRole('button', { name: 'Vou retirar na loja' }).click();
    await page.getByRole('button', { name: 'Continuar', exact: true }).click();
    await page.getByRole('button', { name: /Enviar pedido/ }).click();
    await expect(page.getByRole('heading', { name: /Pedido nº \d+ enviado!/ })).toBeVisible();
    const [salvo] = await sql<{ cliente_documento: string; cliente_farmaerp: { busca: string; codigo: string } }>(`SELECT cliente_documento, cliente_farmaerp FROM pedidos WHERE empresa_id = $1 ORDER BY criado_em DESC LIMIT 1`, [emp.id]);
    expect(salvo.cliente_documento).toBe(CPF_CLIENTE);
    expect(salvo.cliente_farmaerp).toMatchObject({ busca: 'ENCONTRADO', codigo: 'C77' });
    // Uma busca para a lista de endereços, outra ao gravar o pedido.
    expect(buscas).toEqual([JSON.stringify({ document: CPF_CLIENTE }), JSON.stringify({ document: CPF_CLIENTE })]);
    expect(await page.content()).not.toContain('C77');

    // FarmaERP fora do ar: o pedido entra assim mesmo e o caixa procura pelo CPF ao receber.
    fora = true;
    const r = await novoPedido(loja, emp.id);
    const detalhe = (await pedir('GET', `/pedidos/${r.id}`, { token: emp.adminToken })).j;
    expect(detalhe.clienteFarmaerp).toMatchObject({ busca: 'FALHOU', codigo: null });

    await entrar(page, emp.adminEmail, emp.adminSenha);
    await page.getByRole('link', { name: 'Pedidos' }).click();
    const n = (await sql<{ numero: number }>(`SELECT numero FROM pedidos WHERE empresa_id = $1 AND cliente_farmaerp->>'busca' = 'ENCONTRADO'`, [emp.id]))[0].numero;
    await page.getByTestId('linha-pedido').filter({ hasText: `nº ${n}` }).click();
    await expect(page.getByTestId('cliente-farmaerp')).toHaveText('Cadastro no FarmaERP: código C77');
    await expect(page.getByTestId('detalhe-pedido')).toContainText('CPF 529.982.247-25');
  } finally {
    servidor.close();
  }
});
