import { expect, test } from '@playwright/test';
import { SUPER } from './apoio';

test.use({ storageState: { cookies: [], origins: [] } });

test('menu lateral recolhe, abre com o mouse e o teclado, e trava aberto', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await page.getByLabel('E-mail').fill(SUPER.email);
  await page.getByLabel('Senha').fill(SUPER.senha);
  await page.getByRole('button', { name: 'Entrar' }).click();
  const barra = page.getByTestId('barra-lateral');
  const largura = async () => Math.round((await barra.boundingBox())!.width);
  const link = page.getByRole('link', { name: 'Cobrança', exact: true });
  await expect(page.getByRole('button', { name: 'Abrir menu' })).toBeVisible();
  await expect.poll(largura).toBe(56);
  await expect(link).toBeHidden();
  await page.screenshot({ path: 'test-results/menu-recolhido.png' });

  // Mouse: abre por cima, sem empurrar a página, e fecha ao escolher a tela.
  const antes = (await page.getByRole('banner').boundingBox())!.x;
  await page.mouse.move(28, 400);
  await expect.poll(largura).toBe(256);
  expect((await page.getByRole('banner').boundingBox())!.x).toBe(antes);
  await page.screenshot({ path: 'test-results/menu-aberto.png' });
  await link.click();
  await expect(page).toHaveURL(/\/cobranca$/);
  await page.mouse.move(900, 400);
  await expect.poll(largura).toBe(56);

  // Teclado: abre, o foco vai para o menu e Esc fecha.
  await page.getByRole('button', { name: 'Abrir menu' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('link', { name: 'Início', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect.poll(largura).toBe(56);

  // Travado, fica aberto mesmo depois de recarregar, e a página abre espaço.
  await page.mouse.move(28, 400);
  await page.getByRole('button', { name: 'Travar menu aberto' }).click();
  await page.mouse.move(900, 400);
  await page.reload();
  await expect(link).toBeVisible();
  await expect.poll(largura).toBe(256);
  expect((await page.getByRole('banner').boundingBox())!.x).toBe(256);
  await page.screenshot({ path: 'test-results/menu-travado.png' });
  await page.getByRole('button', { name: 'Travar menu aberto' }).click();
  await page.mouse.move(900, 400);
  await expect.poll(largura).toBe(56);

  // No celular segue como era: os itens na faixa de cima.
  await page.setViewportSize({ width: 375, height: 700 });
  await expect(link).toBeVisible();
  await expect(page.getByRole('button', { name: 'Abrir menu' })).toBeHidden();
});
