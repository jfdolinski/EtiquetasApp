import { describe, expect, it } from 'vitest';
import { AVISO_PONTO_APROXIMADO, comAvisoDeAproximado, escolherPonto, type ResultadoEndereco } from './entregas';

const LOJA = { lat: -25.43, lon: -49.27 };
const perto = (norte: number, extra: Partial<ResultadoEndereco> = {}): ResultadoEndereco => ({ lat: LOJA.lat + norte / 111_320, lon: LOJA.lon, endereco: 'x', cidades: ['Curitiba'], uf: 'PR', exato: false, ...extra });

describe('escolherPonto', () => {
  const esperado = { cidade: 'Curitiba', uf: 'PR', comNumero: true };
  const loja = { base: LOJA, raioKm: 10 };

  it('recusa a rua de mesmo nome em outra cidade, mesmo vindo primeiro', () => {
    const outra = perto(2000, { cidades: ['Pinhais'] });
    const certa = perto(3000);
    expect(escolherPonto([outra, certa], esperado, loja)).toMatchObject({ lat: certa.lat });
    expect(escolherPonto([outra], esperado, loja)).toBeNull();
  });

  it('confere o estado e aceita qualquer nome do município (cidade, vila, município)', () => {
    expect(escolherPonto([perto(100, { uf: 'SC' })], esperado, loja)).toBeNull();
    expect(escolherPonto([perto(100, { cidades: ['Boqueirão', 'Curitiba'] })], { ...esperado, cidade: 'curitíba' }, loja)).not.toBeNull();
  });

  it('recusa o que fica longe da loja (raio + 5 km) e, sem base, não mede', () => {
    expect(escolherPonto([perto(16_000)], esperado, loja)).toBeNull();
    expect(escolherPonto([perto(14_000)], esperado, loja)).not.toBeNull();
    expect(escolherPonto([perto(500_000)], esperado, { base: null, raioKm: 10 })).not.toBeNull();
  });

  it('prefere o que tem o número; sem o número, o ponto é aproximado', () => {
    const rua = perto(100);
    const casa = perto(900, { exato: true });
    expect(escolherPonto([rua, casa], esperado, loja)).toEqual({ lat: casa.lat, lon: casa.lon, qualidade: 'EXATO' });
    expect(escolherPonto([rua], esperado, loja)?.qualidade).toBe('APROXIMADO');
    expect(escolherPonto([casa], { ...esperado, comNumero: false }, loja)?.qualidade).toBe('APROXIMADO');
  });

  it('resultado sem cidade nem estado não passa quando se sabe a cidade; texto livre confere só a distância', () => {
    const semDetalhes = { lat: LOJA.lat, lon: LOJA.lon, endereco: 'x' };
    expect(escolherPonto([semDetalhes], esperado, loja)).toBeNull();
    expect(escolherPonto([semDetalhes], { comNumero: true }, loja)?.qualidade).toBe('APROXIMADO');
  });

  it('o aviso vai na frente das instruções, sem passar de 300 caracteres', () => {
    expect(comAvisoDeAproximado('')).toBe(AVISO_PONTO_APROXIMADO);
    expect(comAvisoDeAproximado('Portão azul')).toBe(`${AVISO_PONTO_APROXIMADO} Portão azul`);
    expect(comAvisoDeAproximado('a'.repeat(400))).toHaveLength(300);
  });
});

describe('enderecoDaBase', () => {
  it('ponto marcado sem endereço escrito ainda passa na conferência da chamada', async () => {
    const { enderecoDaBase, problemaNaChamada } = await import('./entregas-chamadas');
    expect(enderecoDaBase({ endereco: '' })).toBe('Ponto de partida da empresa');
    expect(enderecoDaBase({ endereco: ' Rua A, 10 ' })).toBe('Rua A, 10');
    const vazio = { contato: '', telefone: '', instrucoes: '' };
    const origem = { lat: -23.55, lon: -46.63, endereco: enderecoDaBase({ endereco: '' }), ...vazio };
    const destino = { lat: -23.56, lon: -46.65, endereco: 'Rua do Cliente, 30', ...vazio };
    expect(problemaNaChamada({ tipo: 'ENTREGA', origem, destino, serieEsperada: null, observacao: '' } as never)).toBeNull();
  });
});
