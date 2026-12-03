import { expect, test, type Page } from '@playwright/test';
import { SUPER } from './apoio';

/** Aba aberta antes de uma publicação: o arquivo da tela não existe mais no servidor. */

async function entrar(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill(SUPER.email);
  await page.getByLabel('Senha').fill(SUPER.senha);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('link', { name: 'Entregadores' })).toBeVisible();
}

test('arquivo que sumiu recarrega a página e a tela abre', async ({ page }) => {
  await entrar(page);
  let faltas = 0;
  await page.route(/assets\/Entregadores-.*\.js/, (r) => (faltas++ === 0 ? r.fulfill({ status: 404, contentType: 'text/html', body: '404' }) : r.continue()));
  await page.getByRole('link', { name: 'Entregadores' }).click();
  await expect(page.getByRole('heading', { name: 'Entregadores', level: 1 })).toBeVisible();
  expect(faltas).toBe(2);
});

test('se continuar faltando, mostra o aviso em vez da tela branca, sem recarregar sem parar', async ({ page }) => {
  await entrar(page);
  let faltas = 0;
  await page.route(/assets\/Entregadores-.*\.js/, (r) => {
    faltas++;
    return r.fulfill({ status: 404, contentType: 'text/html', body: '404' });
  });
  await page.getByRole('link', { name: 'Entregadores' }).click();
  await expect(page.getByText('Não foi possível abrir esta tela')).toBeVisible();
  expect(faltas).toBe(2);
  await page.unroute(/assets\/Entregadores-.*\.js/);
  await page.getByRole('button', { name: 'Recarregar a página' }).click();
  await expect(page.getByRole('heading', { name: 'Entregadores', level: 1 })).toBeVisible();
});
