import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { criarEmpresa, login, pedir, sql, superToken, type EmpresaTeste } from './apoio';

let tokenSuper: string;

const SEMPRE_ABERTA = Array.from({ length: 7 }, () => [{ inicio: '00:00', fim: '23:59' }]);
const ITENS = [
  { codigo: '10', nome: 'Arroz Tipo 1 5kg', precoCentavos: 2490, estoque: 50, codigoBarras: '7891234567895' },
  { codigo: '11', nome: 'Feijão Carioca 1kg', precoCentavos: 849, estoque: 50 },
];
const ENDERECO = { cep: '01001000', rua: 'Praça da Sé', numero: '10', semNumero: false, complemento: '', bairro: 'Sé', cidade: 'São Paulo', uf: 'SP' };
const ip = () => `10.97.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;

async function prepararLoja(empresa: EmpresaTeste) {
  const codigo = randomUUID().replace(/-/g, '').slice(0, 12);
  const impressora = randomUUID();
  await sql(`INSERT INTO impressoras (id, empresa_id, nome, linguagem, endereco, atualizado_em) VALUES ($1, $2, 'Térmica do caixa', 'ESCPOS', '127.0.0.1:9100', now())`, [impressora, empresa.id]);
  const config = {
    colunaCodigo: 'codigo', colunaNome: 'descricao', colunaPreco: 'preco', colunaPrecoDe: null, colunaUnidade: null, colunaCategoria: null, colunaEstoque: 'estoque', colunaCodigoBarras: 'ean', comFotos: false,
    pedidoMinimoCentavos: null,
    modalidades: { ENTREGA: { ativa: true, precoCentavos: 500 }, AGENDADA: { ativa: false, precoCentavos: 0 }, EXPRESSA: { ativa: false, precoCentavos: 0 }, RETIRADA: { ativa: true, precoCentavos: 0 } },
    mensagem: '', enderecoRetirada: 'Rua das Flores, 100', agendamento: { dias: 3, duracaoMinutos: 120 }, impressoraFolhaId: impressora,
  };
  await sql(`UPDATE empresas SET nome_fantasia = 'Mercadinho Bom Preço', horario_funcionamento = $2 WHERE id = $1`, [empresa.id, JSON.stringify(SEMPRE_ABERTA)]);
  await sql(
    `INSERT INTO configuracoes_pedidos (id, empresa_id, ativo, codigo_link, config, itens, quantidade_itens, dados_em, validade_minutos, atualizado_em) VALUES ($1, $2, true, $3, $4, $5, 2, now() at time zone 'utc', 120, now())`,
    [randomUUID(), empresa.id, codigo, JSON.stringify(config), JSON.stringify(ITENS)],
  );
  return { codigo, impressora };
}

async function fazerPedido(codigo: string, extra: Record<string, unknown> = {}) {
  const r = await pedir('POST', `/loja/${codigo}/pedidos`, {
    corpo: { itens: [{ codigo: '10', quantidade: 2, precoCentavos: 2490 }, { codigo: '11', quantidade: 1, precoCentavos: 849 }], nome: 'Maria Silva', telefone: '11987654321', modalidade: 'ENTREGA', endereco: ENDERECO, agendamento: null, pagamento: 'DINHEIRO', trocoParaCentavos: 10000, observacao: 'Tocar o interfone', ...extra },
    ip: ip(),
  });
  expect(r.status).toBe(201);
  return r.j as { numero: number; codigo: string };
}

async function usuarioCom(empresa: EmpresaTeste, nome: string, permissoes: string[], codigoErp?: string) {
  const perfil = await pedir('POST', '/perfis', { token: empresa.adminToken, corpo: { nome: `${nome} ${randomUUID().slice(0, 6)}`, permissoes } });
  expect(perfil.status).toBe(201);
  const email = `${randomUUID().slice(0, 8)}@e2e.local`;
  const u = await pedir('POST', '/usuarios', { token: empresa.adminToken, corpo: { nome, email, senha: 'SenhaUsuario123', perfilId: perfil.j.id, ...(codigoErp ? { codigoErp } : {}) } });
  expect(u.status).toBe(201);
  return { id: u.j.id as string, email, token: await login(email, 'SenhaUsuario123') };
}

async function entrar(page: Page, email: string, senha: string) {
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': ip() });
  await page.goto('/');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha').fill(senha);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('link', { name: 'Minha conta' }).first()).toBeVisible();
}

test.beforeAll(async () => {
  tokenSuper = await superToken();
});

const SEPARACAO = { exigirConferencia: true, prazos: { A_SEPARAR: 10, SEPARANDO: 20, AGUARDANDO_CLIENTE: null, PRONTO: 5, SAIU: null } };
const configurar = (empresa: EmpresaTeste, separacao: unknown) => sql(`UPDATE configuracoes_pedidos SET config = config || $2::jsonb WHERE empresa_id = $1`, [empresa.id, JSON.stringify({ separacao })]);

test('API: separação com conferência, um separador por vez, tempos de cada fase e auditoria', async () => {
  const e = await criarEmpresa(tokenSuper);
  const outra = await criarEmpresa(tokenSuper);
  const { codigo } = await prepararLoja(e);
  await configurar(e, SEPARACAO);
  const feito = await fazerPedido(codigo);
  const ana = await usuarioCom(e, 'Ana', ['pedido.ver', 'pedido.gerenciar']);
  const beto = await usuarioCom(e, 'Beto', ['pedido.ver', 'pedido.gerenciar']);
  const soVe = await usuarioCom(e, 'Só vê', ['pedido.ver']);
  const [p] = (await pedir('GET', '/pedidos', { token: ana.token })).j;
  expect(p).toMatchObject({ tempo: { fase: 'A_SEPARAR', prazoMinutos: 10 }, separacao: null, clienteRecusou: false });
  expect(p.tempo.segundos).toBeGreaterThanOrEqual(0);
  expect(p.tempo.segundos).toBeLessThan(30);
  const acao = (quem: { token: string }, caminho: string, corpo: unknown = {}) => pedir('POST', `/pedidos/${p.id}/separacao/${caminho}`, { token: quem.token, corpo });
  const situacao = (quem: { token: string }, s: string) => pedir('POST', `/pedidos/${p.id}/situacao`, { token: quem.token, corpo: { situacao: s } });

  // Permissão, isolamento e nada de conferir sem começar.
  expect((await acao(soVe, 'iniciar')).status).toBe(403);
  expect((await acao({ token: outra.adminToken }, 'iniciar')).status).toBe(404);
  expect((await pedir('GET', `/pedidos/${p.id}/auditoria`, { token: outra.adminToken })).status).toBe(404);
  expect((await acao(ana, 'conferir', { codigo: '10' })).status).toBe(409);
  expect((await situacao(ana, 'EM_SEPARACAO')).j.message).toMatch(/0 de 3/);

  // Um separador por vez; outro só assumindo.
  const inicio = await Promise.all([acao(ana, 'iniciar'), acao(beto, 'iniciar')]);
  expect(inicio.map((r) => r.status).sort()).toEqual([201, 409]);
  const [dono, fora] = inicio[0].status === 201 ? [ana, beto] : [beto, ana];
  expect((await acao(fora, 'conferir', { codigo: '10' })).status).toBe(409);
  expect((await acao(fora, 'devolver')).status).toBe(409);
  const assumido = await acao(fora, 'iniciar', { assumir: true });
  expect(assumido.j).toMatchObject({ tempo: { fase: 'SEPARANDO', prazoMinutos: 20 }, separacao: { minha: true } });
  expect((await pedir('GET', `/pedidos/${p.id}`, { token: dono.token })).j.separacao.minha).toBe(false);

  const doCliente = async () => (await pedir('GET', `/loja/pedido/${feito.codigo}`, { ip: ip() })).j;
  expect(await doCliente()).toMatchObject({ situacao: 'NOVO', separando: true });
  expect(JSON.stringify(await doCliente())).not.toContain('Beto');

  // Leituras juntas não se perdem, e não passam do pedido.
  await Promise.all([acao(fora, 'conferir', { codigo: '7891234567895' }), acao(fora, 'conferir', { codigo: '10' })]);
  expect((await pedir('GET', `/pedidos/${p.id}`, { token: fora.token })).j.conferencia).toEqual({ 10: 2 });
  expect((await acao(fora, 'conferir', { codigo: '10' })).j.message).toMatch(/tem só 2/);
  expect((await acao(fora, 'conferir', { codigo: '999' })).j.message).toMatch(/não é de nenhum produto/);
  expect((await acao(fora, 'conferir', { codigo: '11', quantidade: -1 })).status).toBe(400);
  expect((await situacao(fora, 'EM_SEPARACAO')).j.message).toMatch(/2 de 3/);
  expect((await acao(fora, 'reiniciar')).j.conferencia).toEqual({});

  // Alteração: a fase espera o cliente e volta para a separação quando ele recusa ou aceita.
  const propor = (itens: unknown[]) => pedir('POST', `/pedidos/${p.id}/proposta`, { token: fora.token, corpo: { itens, modalidade: 'ENTREGA', taxaCentavos: 500, descontoCentavos: 0, agendamento: null, mensagem: '' } });
  const responder = (versao: string, aceita: boolean) => pedir('POST', `/loja/pedido/${feito.codigo}/resposta`, { corpo: { versao, aceita }, ip: ip() });
  const p1 = await propor([{ codigo: '11', quantidade: 0 }]);
  expect(p1.j.tempo).toMatchObject({ fase: 'AGUARDANDO_CLIENTE', prazoMinutos: null });
  expect((await acao(fora, 'conferir', { codigo: '10' })).status).toBe(400);
  expect((await responder(p1.j.proposta.versao, false)).status).toBe(201);
  expect((await pedir('GET', '/pedidos', { token: fora.token })).j[0]).toMatchObject({ clienteRecusou: true, tempo: { fase: 'SEPARANDO' } });
  const p2 = await propor([{ codigo: '11', quantidade: 0 }]);
  expect((await responder(p2.j.proposta.versao, true)).status).toBe(201);

  // Devolver zera; quem pega de novo confere e conclui: é o aceite.
  expect((await acao(fora, 'devolver')).j).toMatchObject({ separacao: null, tempo: { fase: 'A_SEPARAR' } });
  await acao(dono, 'iniciar');
  expect((await acao(dono, 'conferir', { codigo: '10', quantidade: 2 })).j.conferencia).toEqual({ 10: 2 });
  expect((await situacao(fora, 'EM_SEPARACAO')).status).toBe(409);
  const aceito = await situacao(dono, 'EM_SEPARACAO');
  expect(aceito.j).toMatchObject({ situacao: 'EM_SEPARACAO', separacao: null, tempo: { fase: 'PRONTO', prazoMinutos: 5 } });
  expect(aceito.j.historico.at(-1).texto).toBe('Separação concluída e pedido aceito (2 de 2 conferidos)');
  expect((await acao(dono, 'conferir', { codigo: '10' })).status).toBe(400);
  await configurar(e, { ...SEPARACAO, prazos: { ...SEPARACAO.prazos, PRONTO: 99 } });
  await situacao(dono, 'PRONTO');
  expect((await situacao(dono, 'CONCLUIDO')).j.tempo).toBeNull();

  const a = (await pedir('GET', `/pedidos/${p.id}/auditoria`, { token: soVe.token })).j;
  expect(a.incompleta).toBe(false);
  expect(a.fases.map((f: { fase: string }) => f.fase)).toEqual(['A_SEPARAR', 'SEPARANDO', 'AGUARDANDO_CLIENTE', 'SEPARANDO', 'AGUARDANDO_CLIENTE', 'SEPARANDO', 'A_SEPARAR', 'SEPARANDO', 'PRONTO', 'SAIU']);
  expect(a.fases.every((f: { fim: string | null }) => f.fim)).toBe(true);
  // Uma fase começa exatamente quando a outra termina, e o limite é o que valia na hora.
  for (let i = 1; i < a.fases.length; i++) expect(a.fases[i].inicio).toBe(a.fases[i - 1].fim);
  expect(a.fases[8].prazoMinutos).toBe(5);
  expect(a.totais.find((t: { fase: string }) => t.fase === 'SEPARANDO').vezes).toBe(4);
  const textos = a.eventos.map((x: { texto: string }) => x.texto);
  for (const t of ['Pedido nº 1 recebido pelo link da loja', 'Separação iniciada', 'Arroz Tipo 1 5kg: conferido 1 de 2', 'Conferência reiniciada', 'O cliente recusou a alteração', 'Devolvido para a lista', 'Arroz Tipo 1 5kg: conferido 2 de 2 (era 0)']) expect(textos).toContain(t);
  const campos = a.eventos.flatMap((x: { campos: unknown[] }) => x.campos);
  expect(campos).toContainEqual({ campo: 'Produtos', de: '2 × Arroz Tipo 1 5kg (R$ 24,90); 1 × Feijão Carioca 1kg (R$ 8,49)', para: '2 × Arroz Tipo 1 5kg (R$ 24,90)' });
  expect(JSON.stringify(a)).not.toMatch(/Maria Silva|11987654321|interfone/);
});

test('API: sem exigir conferência o aceite antigo continua, o cancelamento do cliente fecha o tempo e o pedido antigo não inventa tempo', async () => {
  const e = await criarEmpresa(tokenSuper);
  const { codigo } = await prepararLoja(e);
  await fazerPedido(codigo);
  const [p] = (await pedir('GET', '/pedidos', { token: e.adminToken })).j;
  // Como um pedido de antes do controle.
  await sql('DELETE FROM fases_pedido WHERE pedido_id = $1', [p.id]);
  await sql('DELETE FROM auditoria_pedido WHERE pedido_id = $1', [p.id]);
  expect((await pedir('GET', '/pedidos', { token: e.adminToken })).j[0].tempo).toEqual({ fase: 'A_SEPARAR', segundos: null, prazoMinutos: null });
  expect((await pedir('POST', `/pedidos/${p.id}/situacao`, { token: e.adminToken, corpo: { situacao: 'EM_SEPARACAO' } })).j.situacao).toBe('EM_SEPARACAO');
  expect((await pedir('GET', `/pedidos/${p.id}/auditoria`, { token: e.adminToken })).j).toMatchObject({ incompleta: true, fases: [{ fase: 'PRONTO' }] });

  // Cancelado pelo cliente: o tempo também fecha (não passou pelo painel).
  const b = await fazerPedido(codigo);
  const [q] = (await pedir('GET', '/pedidos?situacao=NOVO', { token: e.adminToken })).j;
  expect((await pedir('POST', `/loja/pedido/${b.codigo}/cancelar`, { corpo: {}, ip: ip() })).status).toBe(201);
  const a = (await pedir('GET', `/pedidos/${q.id}/auditoria`, { token: e.adminToken })).j;
  expect(a.fases).toHaveLength(1);
  expect(a.fases[0].fim).not.toBeNull();
});

test('pela tela: separar com o leitor, pedir alteração, concluir e ver a auditoria', async ({ page }) => {
  const e = await criarEmpresa(tokenSuper);
  const { codigo } = await prepararLoja(e);
  await configurar(e, SEPARACAO);
  await fazerPedido(codigo);
  await fazerPedido(codigo, { nome: 'Paulo Souza', modalidade: 'RETIRADA', endereco: null, pagamento: 'PIX', trocoParaCentavos: null });
  // O segundo já passou do limite de 10 minutos.
  await sql(`UPDATE fases_pedido SET inicio = inicio - interval '12 minutes' WHERE empresa_id = $1 AND pedido_id = (SELECT id FROM pedidos WHERE empresa_id = $1 AND numero = 2)`, [e.id]);
  await page.setViewportSize({ width: 1500, height: 1000 });
  const erros: string[] = [];
  page.on('console', (m) => m.type() === 'error' && erros.push(m.text()));
  await entrar(page, e.adminEmail, e.adminSenha);
  await page.getByRole('link', { name: 'Pedidos' }).click();
  await expect(page.getByTestId('linha-pedido').filter({ hasText: 'Paulo Souza' }).getByTestId('cronometro')).toHaveAttribute('data-sinal', 'ESTOURADO');
  await page.screenshot({ path: 'test-results/separacao-lista.png' });
  await page.getByTestId('linha-pedido').filter({ hasText: 'Maria Silva' }).click();
  const detalhe = page.getByTestId('detalhe-pedido');
  await detalhe.getByRole('button', { name: 'Começar a separar' }).click();
  await expect(detalhe.getByTestId('com-quem')).toContainText('com você');
  await expect(page.getByRole('button', { name: /^Em separação ?1$/ })).toBeVisible();
  const concluir = detalhe.getByRole('button', { name: 'Concluir separação' });
  await expect(concluir).toBeDisabled();

  // Duas leituras seguidas, como o leitor faz.
  const campo = detalhe.getByLabel('Código de barras ou código do produto');
  await expect(campo).toBeFocused();
  await page.keyboard.type('7891234567895');
  await page.keyboard.press('Enter');
  await page.keyboard.type('7891234567895');
  await page.keyboard.press('Enter');
  await expect(detalhe.getByTestId('progresso')).toHaveText('Conferido 2 de 3');
  await page.keyboard.type('555');
  await page.keyboard.press('Enter');
  await expect(detalhe.getByText('O código 555 não é de nenhum produto deste pedido.')).toBeVisible();

  // Mudou a quantidade a separar: o botão vira alteração para o cliente, já preenchida.
  const feijao = detalhe.getByTestId('item-separacao').filter({ hasText: 'Feijão' });
  await feijao.click();
  await detalhe.getByRole('button', { name: 'Mais um' }).click();
  await detalhe.getByRole('button', { name: 'Enviar alteração ao cliente' }).click();
  await expect(page.getByLabel('Quantidade de Feijão Carioca 1kg')).toHaveValue('2');
  await page.keyboard.press('Escape');
  await expect(detalhe).toBeVisible();
  await detalhe.getByRole('button', { name: 'Menos um' }).click();

  // Ctrl+Q confere pela quantidade.
  page.once('dialog', (d) => void d.accept('1'));
  await page.keyboard.press('Control+q');
  await expect(detalhe.getByTestId('progresso')).toHaveText('Conferido 3 de 3');
  // Ctrl+R pergunta antes de zerar, e não recarrega a página.
  let pergunta = '';
  page.once('dialog', (d) => { pergunta = d.message(); void d.dismiss(); });
  await page.keyboard.press('Control+r');
  await expect.poll(() => pergunta).toMatch(/Zerar a conferência/);
  await expect(detalhe.getByTestId('progresso')).toHaveText('Conferido 3 de 3');
  await page.screenshot({ path: 'test-results/separacao.png' });
  // Enter com o campo vazio e tudo conferido conclui.
  await campo.focus();
  await page.keyboard.press('Enter');
  await expect(detalhe.getByRole('button', { name: 'Saiu para entrega' })).toBeVisible();

  await detalhe.getByRole('button', { name: 'Auditoria e tempos do pedido' }).click();
  const auditoria = page.getByTestId('auditoria-pedido');
  await expect(auditoria.getByTestId('tempos-pedido').getByRole('row')).toHaveCount(4);
  await expect(auditoria.getByText('Separação concluída e pedido aceito (3 de 3 conferidos)')).toBeVisible();
  await page.screenshot({ path: 'test-results/separacao-auditoria.png' });
  await auditoria.getByRole('button', { name: 'Conferência' }).click();
  await expect(auditoria.getByText('Feijão Carioca 1kg: conferido 1 de 1 (era 0)')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(detalhe).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(detalhe).toHaveCount(0);

  await page.getByRole('button', { name: 'Configuração' }).or(page.getByRole('tab', { name: 'Configuração' })).first().click();
  await expect(page.getByLabel('A separar (minutos)')).toHaveValue('10');
  await page.getByLabel('A separar (minutos)').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/separacao-config.png' });
  expect(erros.filter((t) => !/Failed to load resource/.test(t))).toEqual([]);
});
