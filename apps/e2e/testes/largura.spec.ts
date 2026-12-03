import { expect, test } from '@playwright/test';
import { criarEmpresa, superToken } from './apoio';

/** Em janela estreita, a página não pode rolar para o lado (tabela larga rola dentro da própria caixa). */
test('páginas com abas cabem em qualquer largura', async ({ page }) => {
  test.setTimeout(180_000);
  const emp = await criarEmpresa(await superToken());
  await page.route('https://tile.openstreetmap.org/**', (r) => r.abort());
  await page.goto('/');
  await page.getByLabel('E-mail').fill(emp.adminEmail);
  await page.getByLabel('Senha').fill(emp.adminSenha);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('link', { name: 'Minha conta' }).first()).toBeVisible();
  await page.evaluate(() => localStorage.setItem('flow.menu-travado', '0'));
  const estouros: string[] = [];
  let medidas = 0;
  for (const rota of ['/entregas', '/pedidos', '/telas', '/notificacoes']) {
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto(rota);
    const abas = page.getByRole('main').getByRole('tab');
    await expect(abas.first()).toBeVisible();
    const total = await abas.count();
    for (let i = 0; i < total; i++) {
      await abas.nth(i).click();
      await page.waitForTimeout(400);
      const nome = await abas.nth(i).textContent();
      for (const largura of [1366, 1024, 802, 768, 600, 375]) {
        await page.setViewportSize({ width: largura, height: 900 });
        await page.waitForTimeout(60);
        const sobra = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        medidas++;
        if (sobra > 1) {
          const quem = await page.evaluate(() => [...document.querySelectorAll('main *')].filter((e) => e.getBoundingClientRect().right > document.documentElement.clientWidth + 1 && !e.closest('.overflow-x-auto')).slice(0, 3).map((e) => `${e.tagName}.${e.getAttribute('class')?.slice(0, 60)}`));
          estouros.push(`${rota} ${nome} ${largura}: +${sobra} ${quem.join(' > ')}`);
        }
      }
    }
    await page.setViewportSize({ width: 802, height: 900 });
    await abas.first().click();
    await page.screenshot({ path: `test-results/largura${rota.replace('/', '-')}.png` });
  }
  expect(medidas).toBeGreaterThan(100);
  expect(estouros).toEqual([]);
});
