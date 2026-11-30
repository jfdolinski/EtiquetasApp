import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { pedir, sql, superToken } from './apoio';
import { deslocar, empresaComBase, entregadorOnline } from './apoio-entregas';

/** Taxas de entrega: o entregador recebe um percentual da taxa; espera e o resto continuam em reais. */

const longeDeTudo = () => ({ lat: -12 - Math.random() * 2, lon: -50 - Math.random() * 2 });
const parada = (p: { lat: number; lon: number }, endereco: string) => ({ ...p, endereco, contato: '', telefone: '', instrucoes: '' });
// Taxa fixa de R$ 10,00 (base cobre até 50 km), entregador 90 %, espera de R$ 2,00 a cada 10 min depois de 10 min.
const taxas = (percentual: number) => ({
  ENTREGA: { baseCentavos: 1000, porKmCentavos: 0, kmIncluso: 50, esperaToleranciaMinutos: 10, esperaPorBlocoCentavos: 200, percentualEntregador: percentual },
  COLETA: { baseCentavos: 1000, porKmCentavos: 0, kmIncluso: 50, percentualEntregador: 50 },
  DEVOLUCAO_MAQUINA: { baseCentavos: 1500, porKmCentavos: 200, kmIncluso: 2 },
});

test('API: taxa de R$ 10,00 a 90 % com 10 min de espera paga R$ 11,00; a 50 %, R$ 5,00', async () => {
  test.setTimeout(120_000);
  const tokenSuper = await superToken();
  const emp = await empresaComBase(tokenSuper);
  const t = emp.adminToken;
  const C = longeDeTudo();
  const D = deslocar(C, 1500);
  expect((await pedir('PUT', '/entregas/config', { token: t, corpo: { base: { ...C, endereco: 'Rua da Loja, 1' }, raioAtendimentoKm: 10 } })).status).toBe(200);
  expect((await pedir('PUT', '/entregas/taxas', { token: t, corpo: { precos: { ...taxas(90), ENTREGA: { ...taxas(90).ENTREGA, percentualEntregador: 101 } } } })).status).toBe(400);
  expect((await pedir('PUT', '/entregas/taxas', { token: t, corpo: { precos: { ...taxas(90), ENTREGA: { ...taxas(90).ENTREGA, percentualEntregador: 12.5 } } } })).status).toBe(400);
  const salvo = await pedir('PUT', '/entregas/taxas', { token: t, corpo: { precos: taxas(90) } });
  expect(salvo.status, JSON.stringify(salvo.j)).toBe(200);
  // Salvar as taxas não mexe no resto da configuração.
  expect(salvo.j).toMatchObject({ base: { endereco: 'Rua da Loja, 1' }, raioAtendimentoKm: 10, precos: { ENTREGA: { percentualEntregador: 90 } } });

  const corpo = { tipo: 'ENTREGA', origem: parada(C, 'Rua da Loja, 1'), destino: parada(D, 'Rua Cliente, 9'), serieEsperada: null, observacao: '' };
  const previa = (await pedir('POST', '/entregas/chamadas/previa', { token: t, corpo })).j;
  expect(previa).toMatchObject({ taxaCentavos: 1000, percentualEntregador: 90, valorCentavos: 900 });
  const ch = (await pedir('POST', '/entregas/chamadas', { token: t, corpo })).j;
  expect(ch).toMatchObject({ taxaCentavos: 1000, percentualEntregador: 90, valorCentavos: 900 });

  // O entregador vê só a parte dele na oferta.
  const ent = await entregadorOnline(tokenSuper, deslocar(C, 300), `Taxa${randomUUID().slice(0, 4)} Teste`);
  expect((await pedir('POST', `/entregas/chamadas/${ch.id}/oferecer`, { token: t, corpo: { entregadorId: ent.id } })).status).toBe(200);
  const of = (await pedir('GET', '/entregador/oferta', { token: ent.token })).j;
  expect(of.valorCentavos).toBe(900);
  expect(JSON.stringify(of)).not.toContain('taxaCentavos');
  expect((await pedir('POST', `/entregador/ofertas/${of.id}/aceitar`, { token: ent.token })).status).toBe(200);
  const av = (corpoAv: Record<string, unknown>) => pedir('POST', `/entregador/chamadas/${ch.id}/avancar`, { token: ent.token, corpo: corpoAv });
  // 20 min no local: 10 de tolerância + 1 bloco de 10 min = R$ 2,00, em reais.
  expect((await av({ para: 'NA_COLETA', ...C, precisao: 5, em: new Date(Date.now() - 20 * 60_000 - 30_000).toISOString() })).status).toBe(200);
  expect((await av({ para: 'COLETADA', ...C })).status).toBe(200);
  expect((await av({ para: 'NO_DESTINO', ...D, precisao: 5 })).status).toBe(200);
  expect((await av({ para: 'CONCLUIDA', ...D, codigo: ch.codigoConfirmacao })).j.situacao).toBe('CONCLUIDA');
  const fim = (await pedir('GET', `/entregas/chamadas/${ch.id}`, { token: t })).j;
  expect(fim).toMatchObject({ taxaCentavos: 1000, percentualEntregador: 90, esperaCentavos: 200, valorCentavos: 1100 });

  // Financeiro, extrato e relatório usam o que o entregador recebe; a empresa vê a taxa à parte.
  const aPagar = (await pedir('GET', `/entregas/financeiro/a-pagar/${ent.id}`, { token: t })).j;
  expect(aPagar.find((l: { chamadaId: string }) => l.chamadaId === ch.id)).toMatchObject({ valorCentavos: 1100, taxaCentavos: 1000, percentualEntregador: 90 });
  const extrato = (await pedir('GET', '/entregador/extrato?periodo=TUDO', { token: ent.token })).j;
  expect(extrato.linhas.find((l: { chamadaId: string }) => l.chamadaId === ch.id)).toMatchObject({ valorCentavos: 1100, esperaCentavos: 200 });
  expect(extrato.aReceberCentavos).toBe(1100);
  const rel = (await pedir('GET', '/entregas/relatorio', { token: t })).j;
  expect(rel.resumo).toMatchObject({ valorCentavos: 1100, taxasCentavos: 1000 });

  // Coleta a 50 %: R$ 5,00.
  const coleta = (await pedir('POST', '/entregas/chamadas/previa', { token: t, corpo: { ...corpo, tipo: 'COLETA' } })).j;
  expect(coleta).toMatchObject({ taxaCentavos: 1000, percentualEntregador: 50, valorCentavos: 500 });
  // Tabela sem o campo (devolução de máquina): 100 %, como antes.
  const maquina = (await pedir('POST', '/entregas/chamadas/previa', { token: t, corpo: { ...corpo, tipo: 'DEVOLUCAO_MAQUINA', serieEsperada: 'ABC123' } })).j;
  expect(maquina.percentualEntregador).toBe(100);
  expect(maquina.valorCentavos).toBe(maquina.taxaCentavos);
  // Chamada já aberta guarda o percentual: mudar a tabela não muda o que foi combinado.
  expect((await pedir('PUT', '/entregas/taxas', { token: t, corpo: { precos: taxas(40) } })).status).toBe(200);
  const [gravada] = await sql<{ percentual_entregador: number; valor_centavos: number }>(`SELECT percentual_entregador, valor_centavos FROM chamadas_entrega WHERE id = $1`, [ch.id]);
  expect(gravada).toEqual({ percentual_entregador: 90, valor_centavos: 1100 });
});

test('tela: aba Taxas de entrega e a taxa no detalhe da chamada', async ({ page }) => {
  test.setTimeout(90_000);
  const tokenSuper = await superToken();
  const emp = await empresaComBase(tokenSuper);
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': `10.96.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` });
  await page.goto('/');
  await page.getByLabel('E-mail').fill(emp.adminEmail);
  await page.getByLabel('Senha').fill(emp.adminSenha);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('link', { name: 'Minha conta' }).first()).toBeVisible();
  await page.getByRole('link', { name: 'Entregas' }).click();
  await page.getByRole('tab', { name: 'Taxas de entrega' }).click();
  const entrega = page.getByTestId('precos-ENTREGA');
  await expect(entrega.getByLabel('Parte do entregador na taxa (%)')).toHaveValue('100');
  await entrega.getByLabel('Entrega: taxa base (R$)').fill('10,00');
  await entrega.getByLabel('Por km (R$)').fill('0,00');
  await entrega.getByLabel('Km inclusos').fill('50');
  await entrega.getByLabel('Parte do entregador na taxa (%)').fill('101');
  await expect(page.getByText('A parte do entregador vai de 0 a 100 % em Entrega.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Salvar taxas' })).toBeDisabled();
  await entrega.getByLabel('Parte do entregador na taxa (%)').fill('50');
  await page.getByRole('button', { name: 'Salvar taxas' }).click();
  await expect(page.getByText('Taxas salvas.')).toBeVisible();
  await page.screenshot({ path: 'test-results/entregas-taxas-aba.png', fullPage: true });
  const cfg = (await pedir('GET', '/entregas/config', { token: emp.adminToken })).j.config;
  expect(cfg.precos.ENTREGA).toMatchObject({ baseCentavos: 1000, porKmCentavos: 0, kmIncluso: 50, percentualEntregador: 50 });
  // Configuração não tem mais a tabela.
  await page.getByRole('tab', { name: 'Configuração' }).click();
  await expect(page.getByLabel('Parte do entregador na taxa (%)')).toHaveCount(0);

  // A prévia (API) e o detalhe da chamada mostram a taxa e a parte do entregador.
  const corpo = { tipo: 'ENTREGA', origem: parada({ lat: -23.5505, lon: -46.6333 }, 'Praça da Sé, 1'), destino: parada({ lat: -23.5614, lon: -46.6559 }, 'Av. Paulista, 1000'), serieEsperada: null, observacao: '' };
  expect((await pedir('POST', '/entregas/chamadas/previa', { token: emp.adminToken, corpo })).j).toMatchObject({ taxaCentavos: 1000, valorCentavos: 500 });
  const ch = (await pedir('POST', '/entregas/chamadas', { token: emp.adminToken, corpo })).j;
  await page.getByRole('tab', { name: 'Chamadas' }).click();
  await page.getByTestId('linha-chamada').filter({ hasText: String(ch.numero) }).first().click();
  await expect(page.getByTestId('taxa-chamada')).toContainText(/taxa de entrega R\$\s?10,00, entregador recebe 50 %/);
  await page.screenshot({ path: 'test-results/entregas-taxas.png' });
});
