import { assinaturaFarmaerp } from './assinatura';

describe('assinatura do webhook do FarmaERP', () => {
  it('confere com um vetor calculado fora do Node (openssl dgst -sha256 -hmac)', () => {
    // printf '%s' '1764435600.{"event":"order.created","order_id":"42"}' | openssl dgst -sha256 -hmac 'flw_chaveDeTesteFarmaerp_0123456789'
    expect(assinaturaFarmaerp('flw_chaveDeTesteFarmaerp_0123456789', 1764435600, '{"event":"order.created","order_id":"42"}')).toBe('sha256=bf0c97393305849dd694dd90f199906403f80e13dd32f2509015f8c3a8601249');
  });

  it('muda com o corpo, o horário e a chave', () => {
    const base = assinaturaFarmaerp('flw_a', 1, '{}');
    expect(assinaturaFarmaerp('flw_a', 1, '{ }')).not.toBe(base);
    expect(assinaturaFarmaerp('flw_a', 2, '{}')).not.toBe(base);
    expect(assinaturaFarmaerp('flw_b', 1, '{}')).not.toBe(base);
  });
});
