import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { pedir, sql, superToken, type EmpresaTeste } from './apoio';
import { deslocar, empresaComBase, SE } from './apoio-entregas';

/** Taxa por faixas de km: nas chamadas, na loja (com acréscimo por modalidade) e na venda do app. */

// Até 5 km R$ 8,00; até 10 km R$ 10,00; até 20 km R$ 15,00; acima, + R$ 1,00 por km.
const FAIXAS = [
  { ateKm: 5, valorCentavos: 800 },
  { ateKm: 10, valorCentavos: 1000 },
  { ateKm: 20, valorCentavos: 1500 },
];
const TAXAS = {
  ENTREGA: { baseCentavos: 800, porKmCentavos: 100, kmIncluso: 2, porParadaCentavos: 300, percentualEntregador: 80, faixasKm: FAIXAS },
  COLETA: { baseCentavos: 900, porKmCentavos: 200, kmIncluso: 2 },
  DEVOLUCAO_MAQUINA: { baseCentavos: 1500, porKmCentavos: 200, kmIncluso: 2 },
};
const parada = (p: { lat: number; lon: number }, endereco: string) => ({ ...p, endereco, contato: '', telefone: '', instrucoes: '' });
// Sem servidor de rotas nos testes: a rota é a linha reta × 1,4. 5 km ao norte = 7 km de rota.
const A_7_KM = deslocar(SE, 5000);
const A_27_KM = deslocar(SE, 19_300);
const ENDERECO = { cep: '01310100', rua: 'Rua das Faixas', numero: '7', semNumero: false, complemento: '', bairro: 'Centro', cidade: 'São Paulo', uf: 'SP' };
const ITENS = [{ codigo: '10', nome: 'Arroz Tipo 1 5kg', precoCentavos: 2490, estoque: 50 }];
const ip = () => `10.97.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;

/** O cache de endereços responde no lugar do Nominatim (os testes nunca procuram na internet). */
async function enderecoConhecido(texto: string, ponto: { lat: number; lon: number } | null) {
  const chave = texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  await sql(`INSERT INTO cache_geocodificacao (chave, resultados, criado_em) VALUES ($1, $2, now()) ON CONFLICT (chave) DO UPDATE SET resultados = $2, criado_em = now()`, [chave, JSON.stringify(ponto ? [{ ...ponto, endereco: texto }] : [])]);
}

async function lojaPorDistancia(e: EmpresaTeste) {
  const codigo = randomUUID().replace(/-/g, '').slice(0, 12);
  const config = {
    colunaCodigo: 'codigo', colunaNome: 'descricao', colunaPreco: 'preco', colunaPrecoDe: null, colunaUnidade: null, colunaCategoria: null, colunaEstoque: 'estoque', colunaCodigoBarras: null, comFotos: false,
    pedidoMinimoCentavos: null,
    modalidades: { ENTREGA: { ativa: true, precoCentavos: 0 }, AGENDADA: { ativa: false, precoCentavos: 0 }, EXPRESSA: { ativa: true, precoCentavos: 500 }, RETIRADA: { ativa: true, precoCentavos: 0 } },
    taxaPorDistancia: { ativa: true, semPontoCentavos: 1200 },
    mensagem: '', enderecoRetirada: 'Rua das Flores, 100', agendamento: { dias: 3, duracaoMinutos: 120 },
    vendas: { ativo: true, foraDoHorario: true, exigirMinimo: false, descontoMaximoPercentual: 0 },
  };
  await sql(`UPDATE empresas SET nome_fantasia = 'Mercado das Faixas', horario_funcionamento = $2 WHERE id = $1`, [e.id, JSON.stringify(Array.from({ length: 7 }, () => [{ inicio: '00:00', fim: '23:59' }]))]);
  await sql(
    `INSERT INTO configuracoes_pedidos (id, empresa_id, ativo, codigo_link, config, itens, quantidade_itens, dados_em, validade_minutos, atualizado_em) VALUES ($1, $2, true, $3, $4, $5, 1, now() at time zone 'utc', 120, now())`,
    [randomUUID(), e.id, codigo, JSON.stringify(config), JSON.stringify(ITENS)],
  );
  return codigo;
}

const lojaPost = (caminho: string, corpo: unknown) => pedir('POST', `/loja/${caminho}`, { corpo });

test('API: faixas de km na chamada, na loja (com acréscimo) e na venda do app', async () => {
  test.setTimeout(120_000);
  const tokenSuper = await superToken();
  const e = await empresaComBase(tokenSuper);
  const t = e.adminToken;
  const fora = await pedir('PUT', '/entregas/taxas', { token: t, corpo: { precos: { ...TAXAS, ENTREGA: { ...TAXAS.ENTREGA, faixasKm: [FAIXAS[1], FAIXAS[0]] } } } });
  expect(fora.status).toBe(400);
  expect(JSON.stringify(fora.j)).toContain('ordem crescente');
  const salvo = await pedir('PUT', '/entregas/taxas', { token: t, corpo: { precos: TAXAS } });
  expect(salvo.status, JSON.stringify(salvo.j)).toBe(200);
  expect(salvo.j.precos.ENTREGA.faixasKm).toEqual(FAIXAS);

  // Chamada: 7 km cai na faixa até 10 km; o entregador recebe 80 %.
  const corpo = (destino: { lat: number; lon: number }) => ({ tipo: 'ENTREGA', origem: parada(SE, 'Praça da Sé, 1'), destino: parada(destino, 'Rua do Cliente, 9'), serieEsperada: null, observacao: '' });
  const p7 = (await pedir('POST', '/entregas/chamadas/previa', { token: t, corpo: corpo(A_7_KM) })).j;
  expect(p7.metros).toBeGreaterThan(6900);
  expect(p7.metros).toBeLessThan(7100);
  expect(p7).toMatchObject({ valorTabelaCentavos: 1000, taxaCentavos: 1000, percentualEntregador: 80, valorCentavos: 800 });
  // Acima da última faixa: R$ 15,00 + R$ 1,00 por km além dos 20.
  const p27 = (await pedir('POST', '/entregas/chamadas/previa', { token: t, corpo: corpo(A_27_KM) })).j;
  expect(p27.metros).toBeGreaterThan(20_000);
  expect(p27.valorTabelaCentavos).toBe(Math.round(1500 + ((p27.metros - 20_000) / 1000) * 100));
  // Coleta sem faixas segue por base + km.
  const coleta = (await pedir('POST', '/entregas/chamadas/previa', { token: t, corpo: { ...corpo(A_7_KM), tipo: 'COLETA' } })).j;
  expect(coleta.valorTabelaCentavos).toBe(Math.round(900 + (coleta.metros / 1000 - 2) * 200));
  const ch = await pedir('POST', '/entregas/chamadas', { token: t, corpo: corpo(A_7_KM) });
  expect(ch.j).toMatchObject({ taxaCentavos: 1000, valorCentavos: 800 });

  // Loja: pela localização do celular, pelo endereço no mapa e sem dar para medir.
  const codigo = await lojaPorDistancia(e);
  const catalogo = (await pedir('GET', `/loja/${codigo}`)).j;
  expect(catalogo.taxaPorDistancia).toBe(true);
  const precos = (c: { modalidades: { modalidade: string; precoCentavos: number }[] }) => Object.fromEntries(c.modalidades.map((m) => [m.modalidade, m.precoCentavos]));
  const pelaLocalizacao = await lojaPost(`${codigo}/entrega`, { endereco: { ...ENDERECO, localizacao: { latitude: A_7_KM.lat, longitude: A_7_KM.lon, precisaoMetros: 10 } } });
  expect(pelaLocalizacao.status, JSON.stringify(pelaLocalizacao.j)).toBe(201);
  expect(pelaLocalizacao.j.medida).toBe('LOCALIZACAO');
  expect(precos(pelaLocalizacao.j)).toEqual({ ENTREGA: 1000, EXPRESSA: 1500, RETIRADA: 0 });
  await enderecoConhecido('Rua das Faixas, 7, São Paulo, SP', A_7_KM);
  const peloEndereco = await lojaPost(`${codigo}/entrega`, { endereco: ENDERECO });
  expect(peloEndereco.j.medida).toBe('ENDERECO');
  expect(precos(peloEndereco.j)).toEqual({ ENTREGA: 1000, EXPRESSA: 1500, RETIRADA: 0 });
  const semAchar = { ...ENDERECO, rua: 'Rua Que Não Existe', numero: '1' };
  await enderecoConhecido('Rua Que Não Existe, 1, São Paulo, SP', null);
  const semPonto = await lojaPost(`${codigo}/entrega`, { endereco: semAchar });
  expect(semPonto.j.medida).toBe('SEM_PONTO');
  expect(precos(semPonto.j)).toEqual({ ENTREGA: 1200, EXPRESSA: 1700, RETIRADA: 0 });

  const novo = (extra: Record<string, unknown>) => ({ itens: [{ codigo: '10', quantidade: 1, precoCentavos: 2490 }], nome: 'Maria Silva', telefone: '(11) 98765-4321', modalidade: 'EXPRESSA', endereco: ENDERECO, agendamento: null, pagamento: 'PIX', trocoParaCentavos: null, observacao: '', ...extra });
  const mudou = await lojaPost(`${codigo}/pedidos`, novo({ taxaVistaCentavos: 1000 }));
  expect(mudou.status).toBe(409);
  expect(mudou.j).toMatchObject({ taxaCentavos: 1500 });
  expect(mudou.j.message).toContain('R$ 15,00');
  // Página aberta antes da mudança (sem a taxa vista): recusa, ninguém viu a taxa.
  const antiga = await lojaPost(`${codigo}/pedidos`, novo({}));
  expect(antiga.status).toBe(409);
  expect(antiga.j.message).toContain('Atualize a página');
  const enviado = await lojaPost(`${codigo}/pedidos`, novo({ taxaVistaCentavos: 1500 }));
  expect(enviado.status, JSON.stringify(enviado.j)).toBe(201);
  const [gravado] = await sql<{ taxa_centavos: number; total_centavos: number }>(`SELECT taxa_centavos, total_centavos FROM pedidos WHERE empresa_id = $1 AND numero = $2`, [e.id, enviado.j.numero]);
  expect(gravado).toEqual({ taxa_centavos: 1500, total_centavos: 2490 + 1500 });

  // Venda pelo vendedor: a mesma conta.
  const cotVenda = await pedir('POST', '/pedidos/venda/entrega', { token: t, corpo: { endereco: ENDERECO } });
  expect(cotVenda.status, JSON.stringify(cotVenda.j)).toBe(201);
  expect(precos(cotVenda.j)).toEqual({ ENTREGA: 1000, EXPRESSA: 1500, RETIRADA: 0 });
  expect((await pedir('GET', '/pedidos/venda/catalogo', { token: t })).j.taxaPorDistancia).toBe(true);
  const venda = await pedir('POST', '/pedidos/venda', { token: t, corpo: { ...novo({ modalidade: 'ENTREGA', taxaVistaCentavos: 1000 }), descontoCentavos: 0 } });
  expect(venda.status, JSON.stringify(venda.j)).toBe(201);
  const [daVenda] = await sql<{ taxa_centavos: number }>(`SELECT taxa_centavos FROM pedidos WHERE id = $1`, [venda.j.id]);
  expect(daVenda.taxa_centavos).toBe(1000);
});

test('tela: faixas de km na aba Taxas de entrega e a taxa pelo endereço na loja', async ({ page }) => {
  test.setTimeout(120_000);
  const tokenSuper = await superToken();
  const e = await empresaComBase(tokenSuper);
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': ip() });
  await page.goto('/');
  await page.getByLabel('E-mail').fill(e.adminEmail);
  await page.getByLabel('Senha').fill(e.adminSenha);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('link', { name: 'Minha conta' }).first()).toBeVisible();
  await page.getByRole('link', { name: 'Entregas' }).click();
  await page.getByRole('tab', { name: 'Taxas de entrega' }).click();
  const entrega = page.getByTestId('precos-ENTREGA');
  await entrega.getByLabel('Entrega: cobrar por faixas de km').check();
  await expect(entrega.getByLabel('Entrega: taxa base (R$)')).toHaveCount(0);
  await entrega.getByLabel('Faixa 1: até (km)').fill('5');
  await entrega.getByLabel('Faixa 1: taxa (R$)').fill('8,00');
  await entrega.getByRole('button', { name: 'Acrescentar faixa' }).click();
  await entrega.getByLabel('Faixa 2: até (km)').fill('4');
  await expect(page.getByText('As faixas de km de Entrega precisam estar em ordem crescente, sem repetir.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Salvar taxas' })).toBeDisabled();
  await entrega.getByLabel('Faixa 2: até (km)').fill('10');
  await entrega.getByLabel('Faixa 2: taxa (R$)').fill('10,00');
  await expect(entrega.getByText('De 5 km até')).toBeVisible();
  await entrega.getByLabel('Por km acima da última faixa (R$)').fill('1,00');
  await page.getByRole('button', { name: 'Salvar taxas' }).click();
  await expect(page.getByText('Taxas salvas.')).toBeVisible();
  await page.screenshot({ path: 'test-results/entregas-faixas-km.png', fullPage: true });
  const cfg = (await pedir('GET', '/entregas/config', { token: e.adminToken })).j.config;
  expect(cfg.precos.ENTREGA.faixasKm).toEqual([{ ateKm: 5, valorCentavos: 800 }, { ateKm: 10, valorCentavos: 1000 }]);
  expect(cfg.precos.ENTREGA.porKmCentavos).toBe(100);

  // A loja mostra a taxa depois do endereço e manda a vista junto.
  const codigo = await lojaPorDistancia(e);
  await enderecoConhecido('Rua das Faixas, 7, São Paulo, SP', A_7_KM);
  await page.route('**/api/loja/*/cep/*', (r) => r.fulfill({ json: { cep: '01310100', rua: 'Rua das Faixas', bairro: 'Centro', cidade: 'São Paulo', uf: 'SP' } }));
  await page.goto(`/loja/${codigo}`);
  await page.getByRole('button', { name: 'Adicionar Arroz Tipo 1 5kg' }).click();
  await page.getByRole('button', { name: 'Ver carrinho' }).click();
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  await page.getByLabel('Nome').fill('Maria Silva');
  await page.getByLabel('Celular (WhatsApp)').fill('11987654321');
  await expect(page.getByTestId('taxa-ENTREGA')).toHaveText('Pelo endereço');
  await expect(page.getByTestId('taxa-RETIRADA')).toHaveText('Grátis');
  await page.getByLabel('CEP').fill('01310100');
  await expect(page.getByLabel('Rua')).toHaveValue('Rua das Faixas');
  await page.getByLabel('Número', { exact: true }).fill('7');
  await expect(page.getByTestId('taxa-ENTREGA')).toHaveText('R$ 10,00');
  await expect(page.getByTestId('taxa-EXPRESSA')).toHaveText('R$ 15,00');
  await page.screenshot({ path: 'test-results/loja-taxa-distancia.png', fullPage: true });
  await page.getByRole('button', { name: 'Enviar pedido · R$ 34,90' }).click();
  await expect(page.getByRole('heading', { name: /Pedido nº \d+ enviado!/ })).toBeVisible();
  const [salvo] = await sql<{ taxa_centavos: number }>(`SELECT taxa_centavos FROM pedidos WHERE empresa_id = $1 ORDER BY criado_em DESC LIMIT 1`, [e.id]);
  expect(salvo.taxa_centavos).toBe(1000);
});
