import { describe, expect, it } from 'vitest';
import {
  problemaAtualFarmaerp,
  problemaNoEnderecoCorrigidoFarmaerp,
  problemaParaFarmaerp,
  clienteDaRespostaFarmaerp,
  enderecosDaRespostaFarmaerp,
  cpfDoCliente,
  centavosDoDecimal,
  decimalDosCentavos,
  enderecoEmTexto,
  esperaDoWebhookFarmaerp,
  observacaoDaEntrega,
  pedidoParaFarmaerp,
  pedidoLiberadoFarmaerp,
  pedidoPendenteFarmaerp,
  problemaNaConfigFarmaerp,
  problemaNaEntregaFarmaerp,
  statusDoAck,
  statusParaFarmaerp,
  urlDoWebhookFarmaerp,
  vendaDaEntrega,
  type EntregaFarmaerp, problemaNoCnpjFarmaerp, lerAvisoDoFarmaerp , paginaDeProdutosFarmaerp, erroDosProdutosFarmaerp, urlDosProdutosFarmaerp, problemaNoAndamentoFarmaerp, problemaNaTaxaFarmaerp, comCategoriaGeral, vendaDaEntrega, observacaoDaEntrega, problemaNaEntregaFarmaerp, textoDoPagamentoFarmaerp, agendamentoDaVenda, romaneioParaFarmaerp, estadoDoAviso, erroDeRedirecionamentoFarmaerp, pedidoNoCaixaFarmaerp, situacaoMudaPeloCaixa, lerAndamentoDoPedidoFarmaerp, itensDoCaixa, mudancasDoCaixa, notaDoPedido, COLUNAS_CATALOGO_FARMAERP, tabelaDosProdutosFarmaerp, COLUNAS_PRODUTO_FARMAERP, COLUNAS_RESULTADO_FARMAERP, filtroLimpoFarmaerp, aplicarFiltroFarmaerp, MAX_CODIGOS_FILTRO_FARMAERP } from './farmaerp';

const entrega = (e: Partial<EntregaFarmaerp> = {}): EntregaFarmaerp => ({
  id: '0195f3a0-0000-7000-8000-000000000001',
  sale: { code: '3-000042', sold_at: '2026-11-29T14:03:00-03:00', total: '57.80', items: [{ description: 'DIPIRONA 500MG C/10 COMP', quantity: '2' }] },
  recipient: { name: 'Maria Exemplo', phone: '41999990000' },
  address: 'Rua das Flores, 100, ap. 12 - Centro - Curitiba/PR',
  note: 'Interfone quebrado',
  paid: true,
  amount_to_collect: '0.00',
  ...e,
});

describe('decimais em texto', () => {
  it('converte sem ponto flutuante', () => {
    expect(centavosDoDecimal('57.80')).toBe(5780);
    expect(centavosDoDecimal('0.1')).toBe(10);
    expect(centavosDoDecimal('1')).toBe(100);
    expect(centavosDoDecimal('0.07')).toBe(7);
    expect(centavosDoDecimal('19.995')).toBe(2000);
    expect(centavosDoDecimal('19.994')).toBe(1999);
    expect(centavosDoDecimal('1,50')).toBeNull();
    expect(centavosDoDecimal('-1.00')).toBeNull();
    expect(centavosDoDecimal(12.9)).toBeNull();
    expect(decimalDosCentavos(1290)).toBe('12.90');
    expect(decimalDosCentavos(5)).toBe('0.05');
    expect(decimalDosCentavos(0)).toBe('0.00');
  });
});

describe('entrega do FarmaERP', () => {
  it('aceita o exemplo do contrato e os campos opcionais faltando', () => {
    expect(problemaNaEntregaFarmaerp(entrega())).toBeNull();
    const { recipient: _r, note: _n, ...sem } = entrega();
    expect(problemaNaEntregaFarmaerp(sem)).toBeNull();
    expect(problemaNaEntregaFarmaerp(entrega({ recipient: { name: null, phone: null } }))).toBeNull();
  });

  it('recusa com um código curto', () => {
    expect(problemaNaEntregaFarmaerp(null)).toBe('INVALID_BODY');
    expect(problemaNaEntregaFarmaerp(entrega({ id: 'abc' }))).toBe('INVALID_ID');
    expect(problemaNaEntregaFarmaerp(entrega({ address: ' ' }))).toBe('INVALID_ADDRESS');
    expect(problemaNaEntregaFarmaerp(entrega({ sale: { ...entrega().sale, total: '57,80' } }))).toBe('INVALID_TOTAL');
    expect(problemaNaEntregaFarmaerp(entrega({ sale: { ...entrega().sale, items: [{ description: 'X', quantity: 'dois' }] } }))).toBe('INVALID_ITEMS');
    expect(problemaNaEntregaFarmaerp(entrega({ paid: 'sim' as never }))).toBe('INVALID_PAID');
    expect(problemaNaEntregaFarmaerp(entrega({ amount_to_collect: undefined as never }))).toBe('INVALID_AMOUNT_TO_COLLECT');
    for (const c of ['INVALID_BODY', 'INVALID_AMOUNT_TO_COLLECT']) expect(c).toMatch(/^[A-Z0-9_]{1,40}$/);
  });

  it('guarda a venda e monta a observação do entregador sem os itens', () => {
    expect(vendaDaEntrega(entrega())).toMatchObject({ venda: '3-000042', totalCentavos: 5780, itens: [{ descricao: 'DIPIRONA 500MG C/10 COMP', quantidade: '2' }], pago: true, cobrarCentavos: 0 });
    expect(observacaoDaEntrega(entrega())).toBe('Já pago na loja, nada a cobrar. Interfone quebrado');
    expect(observacaoDaEntrega(entrega({ paid: false, amount_to_collect: '25.50', note: null }))).toBe('Cobrar na entrega: R$ 25,50.');
  });
});

describe('status para o webhook', () => {
  const ch = (c: Partial<NonNullable<Parameters<typeof statusParaFarmaerp>[0]['chamada']>> = {}) => ({ cancelada: false, chamada: { situacao: 'ACEITA', comEntregador: true, coletada: false, devolvida: false, entregue: false, ...c } });
  it('segue a chamada', () => {
    expect(statusParaFarmaerp({ cancelada: false, chamada: null })).toBeNull();
    expect(statusParaFarmaerp(ch({ situacao: 'ABERTA', comEntregador: false }))).toBe('assigned');
    expect(statusParaFarmaerp(ch())).toBe('accepted');
    expect(statusParaFarmaerp(ch({ situacao: 'NA_COLETA' }))).toBe('accepted');
    expect(statusParaFarmaerp(ch({ situacao: 'COLETADA', coletada: true }))).toBe('out_for_delivery');
    expect(statusParaFarmaerp(ch({ situacao: 'COLETADA', coletada: true, entregue: true }))).toBe('delivered');
    expect(statusParaFarmaerp(ch({ situacao: 'CONCLUIDA', coletada: true, entregue: true }))).toBe('delivered');
    expect(statusParaFarmaerp(ch({ situacao: 'COLETADA', coletada: true, devolvida: true }))).toBe('failed');
    expect(statusParaFarmaerp(ch({ situacao: 'CONCLUIDA', coletada: true }))).toBe('failed');
    // Chamada cancelada: a entrega volta a esperar outro entregador, nada a avisar.
    expect(statusParaFarmaerp(ch({ situacao: 'CANCELADA' }))).toBeNull();
    expect(statusParaFarmaerp({ cancelada: true, chamada: null })).toBe('cancelled');
  });
});

describe('pedidos para o FarmaERP', () => {
  it('pendente: aceito sem confirmação; cancelado que desceu com orçamento criado ou sem resposta', () => {
    const novo = { cancelado: false, liberado: true, desceu: true };
    const cancelado = { cancelado: true, liberado: false, desceu: true };
    expect(pedidoPendenteFarmaerp(novo, { status: null, resultado: null })).toBe('new');
    expect(pedidoPendenteFarmaerp(novo, { status: 'new', resultado: 'created' })).toBeNull();
    // Recebido ou com alteração esperando o cliente: ainda não desce.
    expect(pedidoPendenteFarmaerp({ ...novo, liberado: false, desceu: false }, { status: null, resultado: null })).toBeNull();
    expect(pedidoPendenteFarmaerp(cancelado, { status: null, resultado: null })).toBe('cancelled');
    // Cancelado antes de aceitar: nunca desceu, nada vai.
    expect(pedidoPendenteFarmaerp({ ...cancelado, desceu: false }, { status: null, resultado: null })).toBeNull();
    expect(pedidoPendenteFarmaerp(cancelado, { status: 'new', resultado: 'created' })).toBe('cancelled');
    expect(pedidoPendenteFarmaerp(cancelado, { status: 'new', resultado: 'rejected' })).toBeNull();
    expect(pedidoPendenteFarmaerp(cancelado, { status: 'new', resultado: 'already_sold' })).toBeNull();
    expect(pedidoPendenteFarmaerp(cancelado, { status: 'cancelled', resultado: 'cancelled' })).toBeNull();
    // O ack "created" chega depois de o pedido ser cancelado: volta como cancelado.
    expect(pedidoPendenteFarmaerp(cancelado, { status: statusDoAck('created'), resultado: 'created' })).toBe('cancelled');
  });

  it('libera o pedido aceito sem alteração esperando o cliente', () => {
    expect(pedidoLiberadoFarmaerp({ situacao: 'NOVO', propostaEm: null })).toBe(false);
    expect(pedidoLiberadoFarmaerp({ situacao: 'EM_SEPARACAO', propostaEm: null })).toBe(true);
    expect(pedidoLiberadoFarmaerp({ situacao: 'EM_SEPARACAO', propostaEm: new Date() })).toBe(false);
    expect(pedidoLiberadoFarmaerp({ situacao: 'PRONTO', propostaEm: null })).toBe(true);
    expect(pedidoLiberadoFarmaerp({ situacao: 'CONCLUIDO', propostaEm: null })).toBe(true);
    expect(pedidoLiberadoFarmaerp({ situacao: 'CANCELADO', propostaEm: null })).toBe(false);
  });

  it('monta o pedido no formato do contrato', () => {
    const p = pedidoParaFarmaerp(
      {
        numero: 9001,
        modalidade: 'ENTREGA',
        endereco: { cep: '80000000', rua: 'Rua Exemplo', numero: '50', semNumero: false, complemento: '', bairro: 'Centro', cidade: 'Curitiba', uf: 'PR' },
        observacao: 'Sem troco para 100',
        pagamento: 'DINHEIRO',
        trocoParaCentavos: 10000,
        taxaCentavos: 500,
        descontoCentavos: 0,
        clienteNome: 'João Exemplo',
        clienteDocumento: null,
        clienteTelefone: '41988880000',
        itens: [{ codigo: '123', nome: 'X', quantidade: 1, precoCentavos: 1290, codigoBarras: '7890000000001' }],
      },
      'new',
    );
    expect(p).toEqual({
      id: '9001',
      status: 'new',
      fulfillment: 'delivery',
      delivery_address: 'Rua Exemplo, 50 - Centro - Curitiba/PR',
      prepaid: false,
      note: 'Sem troco para 100; Pagamento: Dinheiro, troco para R$ 100,00; Taxa de entrega R$ 5,00',
      customer: {
        name: 'João Exemplo', document: null, phone: '41988880000', email: null, code: null, found: null,
        address: { postal_code: '80000000', street: 'Rua Exemplo', number: '50', complement: null, district: 'Centro', city: 'Curitiba', state: 'PR' },
      },
      items: [{ barcode: '7890000000001', product_code: '123', quantity: '1', unit_price: '12.90' }],
    });
    const retirada = pedidoParaFarmaerp({ ...{ numero: 1, modalidade: 'RETIRADA', endereco: null, observacao: '', pagamento: 'PIX', trocoParaCentavos: null, taxaCentavos: 0, descontoCentavos: 0, clienteNome: 'A', clienteDocumento: '123.456.789-09', clienteTelefone: '', itens: [] } }, 'cancelled');
    expect(retirada).toMatchObject({ fulfillment: 'pickup', customer: { document: '12345678909', phone: null } });
    expect(retirada.delivery_address).toBeUndefined();
    expect(enderecoEmTexto({ cep: '', rua: 'Rua A', numero: '', semNumero: true, complemento: 'fundos', bairro: '', cidade: '', uf: '' })).toBe('Rua A, s/n, fundos');
  });
});

describe('configuração e webhook', () => {
  it('confere o ID da filial e o endereço juntos', () => {
    expect(problemaNaConfigFarmaerp({ filialId: null, apiUrl: null, chamarAutomatico: true })).toBeNull();
    expect(problemaNaConfigFarmaerp({ filialId: 'abc', apiUrl: 'https://x.com', chamarAutomatico: true })).toMatch(/ID da filial/);
    expect(problemaNaConfigFarmaerp({ filialId: '0195f3a0-0000-7000-8000-000000000001', apiUrl: null, chamarAutomatico: true })).toMatch(/endereço da API/);
    expect(urlDoWebhookFarmaerp('https://erp.exemplo.com.br/', '0195f3a0-0000-7000-8000-000000000001')).toBe('https://erp.exemplo.com.br/integrations/flow/branches/0195f3a0-0000-7000-8000-000000000001/webhook');
  });

  it('tenta de novo por até 24 h', () => {
    const criado = new Date('2026-11-29T12:00:00Z');
    expect(esperaDoWebhookFarmaerp(1, criado, criado)).toBe(30_000);
    expect(esperaDoWebhookFarmaerp(2, criado, criado)).toBe(60_000);
    expect(esperaDoWebhookFarmaerp(50, criado, new Date(criado.getTime() + 3_600_000))).toBe(3_600_000);
    expect(esperaDoWebhookFarmaerp(50, criado, new Date(criado.getTime() + 23.5 * 3_600_000))).toBeNull();
  });
});

describe('problemaNoCnpjFarmaerp', () => {
  it('confere o CNPJ da filial com o da empresa da chave', () => {
    expect(problemaNoCnpjFarmaerp(undefined, '11222333000181')).toBeNull();
    expect(problemaNoCnpjFarmaerp('  ', '11222333000181')).toBeNull();
    expect(problemaNoCnpjFarmaerp('11.222.333/0001-81', '11222333000181')).toBeNull();
    expect(problemaNoCnpjFarmaerp('11222333000181', '11222333000181')).toBeNull();
    expect(problemaNoCnpjFarmaerp('11444777000161', '11222333000181')).toBe('CNPJ_MISMATCH');
    expect(problemaNoCnpjFarmaerp('11222333000182', '11222333000181')).toBe('INVALID_CNPJ');
    expect(problemaNoCnpjFarmaerp('abc', '11222333000181')).toBe('INVALID_CNPJ');
  });
});

describe('lerAvisoDoFarmaerp', () => {
  const id = '01a21ed5-28d2-7314-b043-d5ee49c88bbc';
  it('tira o ID da filial da frase, do caminho, do endereço completo ou do código solto', () => {
    expect(lerAvisoDoFarmaerp(`Aviso do Flow para esta filial: /integrations/flow/branches/${id}/webhook, no endereço da API do FarmaERP.`)).toEqual({ filialId: id, apiUrl: null });
    expect(lerAvisoDoFarmaerp(`/integrations/flow/branches/${id.toUpperCase()}/webhook`)).toEqual({ filialId: id, apiUrl: null });
    expect(lerAvisoDoFarmaerp(`https://api.farma.com.br/v2/integrations/flow/branches/${id}/webhook`)).toEqual({ filialId: id, apiUrl: 'https://api.farma.com.br/v2' });
    expect(lerAvisoDoFarmaerp(`  ${id} `)).toEqual({ filialId: id, apiUrl: null });
    expect(lerAvisoDoFarmaerp('qualquer coisa')).toEqual({ filialId: null, apiUrl: null });
  });
  it('com o endereço da plataforma, basta o ID da filial', () => {
    expect(problemaNaConfigFarmaerp({ filialId: id, apiUrl: null, chamarAutomatico: true }, 'https://api.farma.com.br')).toBeNull();
    expect(problemaNaConfigFarmaerp({ filialId: id, apiUrl: null, chamarAutomatico: true })).toMatch(/endereço da API/);
    expect(problemaNaConfigFarmaerp({ filialId: null, apiUrl: 'https://x.com.br', chamarAutomatico: true })).toMatch(/ID da filial/);
    expect(problemaNaConfigFarmaerp({ filialId: null, apiUrl: null, chamarAutomatico: true })).toBeNull();
  });
});

describe('produtos do FarmaERP', () => {
  it('lê uma página: decimais em texto ou número, campos desconhecidos de fora', () => {
    const r = paginaDeProdutosFarmaerp({
      products: [
        { code: '10', barcode: '7890000000001', name: ' Dipirona ', price: '12.90', list_price: 15, unit: 'CX', category: 'Analgésicos', stock: '5', manufacturer: 'EMS', active_ingredient: 'Dipirona', cost: '3.00' },
        { code: 11, name: 'Preço com vírgula', price: '12,90', stock: 'muitos' },
        'lixo',
      ],
      next_cursor: 'abc',
    });
    expect(r.proximo).toBe('abc');
    expect(r.registros).toEqual([
      { codigo: '10', codigo_barras: '7890000000001', nome: 'Dipirona', preco: 12.9, preco_de: 15, unidade: 'CX', categoria: 'Analgésicos', estoque: 5, fabricante: 'EMS', principio_ativo: 'Dipirona' },
      { codigo: '11', codigo_barras: null, nome: 'Preço com vírgula', preco: null, preco_de: null, unidade: null, categoria: null, estoque: null, fabricante: null, principio_ativo: null },
    ]);
    expect(paginaDeProdutosFarmaerp({ products: [], next_cursor: null }).proximo).toBeNull();
    expect(paginaDeProdutosFarmaerp({ products: [] }).proximo).toBeNull();
  });

  it('recusa resposta fora do formato e explica o status', () => {
    expect(() => paginaDeProdutosFarmaerp({ items: [] })).toThrow(/products/);
    expect(() => paginaDeProdutosFarmaerp({ products: [], next_cursor: 3 })).toThrow(/next_cursor/);
    expect(erroDosProdutosFarmaerp(404)).toMatch(/ainda não tem a rota de produtos/);
    expect(erroDosProdutosFarmaerp(401)).toMatch(/assinatura/);
    expect(urlDosProdutosFarmaerp('https://api.farma.com.br/', 'f1', 'a b')).toBe('https://api.farma.com.br/integrations/flow/branches/f1/products?limit=1000&cursor=a%20b');
  });
});

describe('versão 2: andamento, taxa e erros da lista', () => {
  it('confere o andamento e o pedido de taxa', () => {
    expect(problemaNoAndamentoFarmaerp({ status: 'accepted', at: '2026-11-29T14:05:00.000Z' })).toBeNull();
    expect(problemaNoAndamentoFarmaerp({ status: 'finished', at: '2026-11-29T14:05:00-03:00' })).toBeNull();
    expect(problemaNoAndamentoFarmaerp({ status: 'delivered', at: '2026-11-29T14:05:00Z' })).toBe('INVALID_STATUS');
    expect(problemaNoAndamentoFarmaerp({ status: 'accepted', at: 'ontem' })).toBe('INVALID_AT');
    expect(problemaNoAndamentoFarmaerp(null)).toBe('INVALID_BODY');
    const ok = { total: '57.80', payment_type: 'cash', mode: 'express', address: 'Rua das Flores, 100', scheduled_for: null };
    expect(problemaNaTaxaFarmaerp(ok)).toBeNull();
    expect(problemaNaTaxaFarmaerp({ ...ok, total: '57,80' })).toBe('INVALID_TOTAL');
    expect(problemaNaTaxaFarmaerp({ ...ok, payment_type: 'pix' })).toBe('INVALID_PAYMENT_TYPE');
    expect(problemaNaTaxaFarmaerp({ ...ok, mode: 'drone' })).toBe('INVALID_MODE');
    expect(problemaNaTaxaFarmaerp({ ...ok, address: 'Rua' })).toBe('INVALID_ADDRESS');
    expect(problemaNaTaxaFarmaerp({ ...ok, mode: 'scheduled' })).toBe('INVALID_SCHEDULED_FOR');
    expect(problemaNaTaxaFarmaerp({ ...ok, mode: 'scheduled', scheduled_for: '2026-12-01T10:00:00-03:00' })).toBeNull();
  });

  it('sem categoria vai para a aba geral só quando os outros têm', () => {
    expect(comCategoriaGeral([{ categoria: 'Medicamentos' }, { categoria: null }])).toEqual([{ categoria: 'Medicamentos' }, { categoria: 'Outros' }]);
    expect(comCategoriaGeral([{ categoria: null }])).toEqual([{ categoria: null }]);
  });

  it('erros da lista pelo status e pelo código', () => {
    expect(erroDosProdutosFarmaerp(401, 'FA674')).toMatch(/assinatura do Flow \(FA674\).*relógio/);
    expect(erroDosProdutosFarmaerp(404, 'FA006')).toMatch(/não conhece esta filial/);
    expect(erroDosProdutosFarmaerp(404)).toMatch(/ainda não tem a rota/);
    expect(erroDosProdutosFarmaerp(422, 'FA005')).toMatch(/erro do Flow/);
    expect(erroDosProdutosFarmaerp(503)).toMatch(/próxima atualização/);
  });
});

describe('versão 2: criação da entrega e romaneio', () => {
  const base = {
    id: '0195f3a0-0000-7000-8000-000000000001',
    sale: { code: '3-000042', sold_at: '2026-11-29T14:03:00-03:00', total: '65.30', items: [{ description: 'DIPIRONA', quantity: '2' }] },
    recipient: { name: 'Maria Exemplo', phone: '41999990000' },
    address: 'Rua das Flores, 100 - Centro',
    paid: false,
    amount_to_collect: '65.30',
  };
  const v2 = {
    ...base,
    reference: 'Portão azul',
    note: 'Interfone quebrado',
    mode: 'express' as const,
    fee: '7.50',
    payment: { on_delivery: true, methods: [{ method: 'cash' as const, amount: '35.30' }, { method: 'credit_card' as const, amount: '30.00' }], change_for: '50.00', change_out: '14.70' },
  };

  it('aceita a versão 1 e a 2, e recusa o que vem fora do formato', () => {
    expect(problemaNaEntregaFarmaerp(base)).toBeNull();
    expect(problemaNaEntregaFarmaerp(v2)).toBeNull();
    expect(problemaNaEntregaFarmaerp({ ...v2, mode: 'drone' })).toBe('INVALID_MODE');
    expect(problemaNaEntregaFarmaerp({ ...v2, mode: 'scheduled' })).toBe('INVALID_SCHEDULED_FOR');
    expect(problemaNaEntregaFarmaerp({ ...v2, fee: '7,50' })).toBe('INVALID_FEE');
    expect(problemaNaEntregaFarmaerp({ ...v2, payment: { ...v2.payment, methods: [{ method: 'boleto', amount: '1.00' }] } })).toBe('INVALID_PAYMENT');
    expect(problemaNaEntregaFarmaerp({ ...v2, campoNovo: { qualquer: 1 } })).toBeNull();
  });

  it('o pagamento em palavras, para o entregador', () => {
    expect(observacaoDaEntrega(v2 as never)).toBe('Entrega expressa. O cliente vai pagar R$ 35,30 em dinheiro e R$ 30,00 no cartão de crédito. Leve R$ 14,70 de troco (troco para R$ 50,00). Referência: Portão azul. Interfone quebrado');
    const pago = { ...base, paid: true, amount_to_collect: '0.00', mode: 'normal' as const, fee: '0.00', payment: { on_delivery: false, methods: [] } };
    expect(observacaoDaEntrega(pago as never)).toBe('Já pago na loja, nada a cobrar.');
    expect(observacaoDaEntrega(base as never)).toBe('Cobrar na entrega: R$ 65,30.');
    const pix = vendaDaEntrega({ ...base, payment: { on_delivery: true, methods: [{ method: 'pix', amount: '65.30' }] } } as never);
    expect(textoDoPagamentoFarmaerp(pix)).toBe('O cliente vai pagar R$ 65,30 no Pix.');
  });

  it('agendada: a coleta 30 min antes, se der a antecedência', () => {
    const agora = new Date('2026-11-30T12:00:00Z');
    expect(agendamentoDaVenda({ agendadaPara: '2026-11-30T15:00:00.000Z' }, agora)).toBe('2026-11-30T14:30:00.000Z');
    expect(agendamentoDaVenda({ agendadaPara: '2026-11-30T12:40:00.000Z' }, agora)).toBeNull();
    expect(agendamentoDaVenda({ agendadaPara: null }, agora)).toBeNull();
    expect(vendaDaEntrega({ ...base, mode: 'scheduled', scheduled_for: '2026-11-30T12:00:00-03:00' } as never).agendadaPara).toBe('2026-11-30T15:00:00.000Z');
  });

  it('romaneio no aviso: a chamada e o entregador; mudou, avisa de novo', () => {
    const estado = (c: Record<string, unknown>) => ({ cancelada: false, chamada: { situacao: 'ABERTA', comEntregador: false, coletada: false, devolvida: false, entregue: false, numero: 12, entregadorNome: null, ...c } });
    expect(romaneioParaFarmaerp(estado({}))).toEqual({ code: 'C-12' });
    expect(romaneioParaFarmaerp(estado({ situacao: 'ACEITA', comEntregador: true, entregadorNome: 'Carlos Exemplo' }))).toEqual({ code: 'C-12', driver: 'Carlos Exemplo' });
    expect(romaneioParaFarmaerp(estado({ situacao: 'CANCELADA' }))).toBeNull();
    expect(estadoDoAviso('assigned', { code: 'C-12' })).toBe('assigned|C-12|');
    expect(estadoDoAviso('accepted', { code: 'C-12', driver: 'Carlos' })).not.toBe(estadoDoAviso('accepted', { code: 'C-12', driver: 'Ana' }));
    expect(estadoDoAviso('cancelled', null)).toBe('cancelled');
  });
});

describe('endereço que redireciona', () => {
  it('diz para onde ia e aponta o site no lugar da API', () => {
    const m = erroDeRedirecionamentoFarmaerp(307, 'https://farma-web.exemplo.com.br/login?next=%2Fintegrations', 'https://farma-web.exemplo.com.br/integrations/flow/branches/x/products');
    expect(m).toBe('O endereço da API do FarmaERP redireciona para farma-web.exemplo.com.br/login (307), a tela de login do site: confira se é o endereço da API, e não o do site, em Entregas › Integração ou em FARMAERP_API_URL no servidor.');
    expect(erroDeRedirecionamentoFarmaerp(301, '/novo', 'https://api.exemplo.com.br/x')).toMatch(/redireciona para api\.exemplo\.com\.br\/novo \(301\): confira/);
    expect(erroDeRedirecionamentoFarmaerp(302, null, 'https://api.exemplo.com.br/x')).toMatch(/^O endereço da API do FarmaERP redireciona \(302\): confira/);
  });
});

describe('andamento do pedido pelo caixa', () => {
  const agora = new Date('2026-11-30T15:00:00Z');
  it('confere quem é do caixa', () => {
    const desde = new Date('2026-11-30T10:00:00Z');
    const aceitoEm = agora;
    expect(pedidoNoCaixaFarmaerp(null, { criadoEm: agora, erpResultado: null, aceitoEm })).toBe(false);
    expect(pedidoNoCaixaFarmaerp(desde, { criadoEm: agora, erpResultado: 'created', aceitoEm })).toBe(true);
    // Desceu pela regra antiga (antes de aceitar): segue no caixa.
    expect(pedidoNoCaixaFarmaerp(desde, { criadoEm: agora, erpResultado: 'created', aceitoEm: null })).toBe(true);
    // Ainda não aceito no Flow: não desceu, a loja trata.
    expect(pedidoNoCaixaFarmaerp(desde, { criadoEm: agora, erpResultado: null, aceitoEm: null })).toBe(false);
    expect(pedidoNoCaixaFarmaerp(desde, { criadoEm: new Date('2026-11-30T09:00:00Z'), erpResultado: null, aceitoEm })).toBe(false);
    expect(pedidoNoCaixaFarmaerp(desde, { criadoEm: agora, erpResultado: 'rejected', aceitoEm })).toBe(false);
  });
  it('pula etapas para a frente e ignora o atrasado', () => {
    expect(situacaoMudaPeloCaixa('NOVO', 'CONCLUIDO')).toBe(true);
    expect(situacaoMudaPeloCaixa('PRONTO', 'EM_SEPARACAO')).toBe(false);
    expect(situacaoMudaPeloCaixa('EM_SEPARACAO', 'EM_SEPARACAO')).toBe(false);
    expect(situacaoMudaPeloCaixa('PRONTO', 'CANCELADO')).toBe(true);
    expect(situacaoMudaPeloCaixa('CANCELADO', 'CONCLUIDO')).toBe(false);
    expect(situacaoMudaPeloCaixa('CONCLUIDO', 'CANCELADO')).toBe(false);
  });
  it('lê o corpo e recusa o que está fora do formato', () => {
    const ok = lerAndamentoDoPedidoFarmaerp({ status: 'accepted', at: '2026-11-30T14:00:00Z', items: [{ product_code: '123', barcode: '7891', name: 'Dipirona', quantity: '2', unit_price: '12.90' }], delivery_fee: '5.00', discount: 1 }, agora);
    expect(ok).toEqual({ status: 'accepted', em: new Date('2026-11-30T14:00:00Z'), motivo: null, itens: [{ codigo: '123', codigoBarras: '7891', nome: 'Dipirona', quantidade: 2, precoCentavos: 1290, unidade: null }], taxaCentavos: 500, descontoCentavos: 100 });
    expect((lerAndamentoDoPedidoFarmaerp({ status: 'ready', at: '2030-01-01T00:00:00Z' }, agora) as { em: Date }).em).toEqual(agora);
    expect(lerAndamentoDoPedidoFarmaerp({ status: 'sold', at: '2026-11-30T14:00:00Z' }, agora)).toEqual({ erro: 'INVALID_STATUS' });
    expect(lerAndamentoDoPedidoFarmaerp({ status: 'ready' }, agora)).toEqual({ erro: 'INVALID_AT' });
    expect(lerAndamentoDoPedidoFarmaerp({ status: 'ready', at: '2026-11-30T14:00:00Z', items: [{ name: 'Sem código', quantity: '1', unit_price: '1.00' }] }, agora)).toEqual({ erro: 'INVALID_ITEMS' });
    expect(lerAndamentoDoPedidoFarmaerp({ status: 'ready', at: '2026-11-30T14:00:00Z', items: [{ product_code: '1', name: 'X', quantity: '1.5', unit_price: '1.00' }] }, agora)).toEqual({ erro: 'INVALID_ITEMS' });
    expect(lerAndamentoDoPedidoFarmaerp({ status: 'ready', at: '2026-11-30T14:00:00Z', delivery_fee: '-1' }, agora)).toEqual({ erro: 'INVALID_FEE' });
    expect(lerAndamentoDoPedidoFarmaerp({ status: 'cancelled', at: '2026-11-30T14:00:00Z', reason: 'x'.repeat(301) }, agora)).toEqual({ erro: 'INVALID_REASON' });
  });
  it('troca os itens mantendo a observação do cliente e conta o que mudou', () => {
    const antigos = [
      { codigo: '123', nome: 'Dipirona', quantidade: 2, precoCentavos: 1290, codigoBarras: '7891', observacao: 'sem caixa', resposta: 'ok' },
      { codigo: '456', nome: 'Paracetamol', quantidade: 1, precoCentavos: 800 },
    ];
    const novos = itensDoCaixa([{ codigo: '999', codigoBarras: '7891', nome: 'Dipirona genérica', quantidade: 1, precoCentavos: 990, unidade: null }, { codigo: '789', codigoBarras: null, nome: 'Novalgina', quantidade: 1, precoCentavos: 1500, unidade: 'CX' }], antigos);
    expect(novos).toEqual([
      { codigo: '123', nome: 'Dipirona genérica', quantidade: 1, precoCentavos: 990, codigoBarras: '7891', observacao: 'sem caixa', resposta: 'ok' },
      { codigo: '789', nome: 'Novalgina', quantidade: 1, precoCentavos: 1500, unidade: 'CX' },
    ]);
    expect(mudancasDoCaixa({ itens: antigos, taxaCentavos: 500, descontoCentavos: 0 }, { itens: novos, taxaCentavos: 700, descontoCentavos: 0 })).toEqual([
      'Dipirona genérica: 2 → 1',
      'preço de Dipirona genérica: R$ 12,90 → R$ 9,90',
      'tirou Paracetamol',
      'incluiu Novalgina (1)',
      'taxa de entrega: R$ 5,00 → R$ 7,00',
    ]);
  });
  it('a observação de cada produto desce no note', () => {
    expect(notaDoPedido({ observacao: '', pagamento: 'PIX', trocoParaCentavos: null, taxaCentavos: 0, descontoCentavos: 0, itens: [{ codigo: '1', nome: 'Dipirona', quantidade: 1, precoCentavos: 100, observacao: 'sem caixa' }] })).toBe('Pagamento: Pix; Obs. Dipirona: sem caixa');
  });
});

describe('conexão do FarmaERP: tabela e filtro da consulta', () => {
  const produtos = [
    { codigo: '10', codigo_barras: '7890000000001', nome: 'Dipirona', preco: 12.9, preco_de: 15, unidade: 'CX', categoria: 'Analgésicos', estoque: 50, fabricante: null, principio_ativo: null },
    { codigo: '11', codigo_barras: '07891000100103', nome: 'Soro', preco: 7.5, preco_de: null, unidade: 'FR', categoria: 'Higiene', estoque: 0, fabricante: null, principio_ativo: null },
    { codigo: '12', codigo_barras: null, nome: 'Gaze', preco: 3.5, preco_de: 3, unidade: null, categoria: 'higiene', estoque: 2, fabricante: null, principio_ativo: null },
  ];

  it('vira tabela com o código de barras em codigo, o interno à parte; preço e estoque como número', () => {
    const t = tabelaDosProdutosFarmaerp(produtos);
    expect(t.colunas).toEqual(['codigo', 'codigo_barras', 'codigo_interno', ...COLUNAS_PRODUTO_FARMAERP.filter((c) => c !== 'codigo' && c !== 'codigo_barras')]);
    expect(t.linhas[0]).toEqual(['7890000000001', '7890000000001', '10', 'Dipirona', 12.9, 15, 'CX', 'Analgésicos', 50, null, null]);
    // Sem código de barras, o interno fica no lugar (a etiqueta continua tendo chave).
    expect(t.linhas[2].slice(0, 3)).toEqual(['12', null, '12']);
    // Os Pedidos continuam com o código interno.
    expect(COLUNAS_CATALOGO_FARMAERP.colunaCodigo).toBe('codigo');
    expect(paginaDeProdutosFarmaerp({ products: [{ code: '10', barcode: '789', name: 'X', price: '1' }], next_cursor: null }).registros[0]).toMatchObject({ codigo: '10', codigo_barras: '789' });
    expect(COLUNAS_RESULTADO_FARMAERP.find((c) => c.nome === 'estoque')).toEqual({ nome: 'estoque', tipo: 'NUMERIC' });
    expect(COLUNAS_RESULTADO_FARMAERP.find((c) => c.nome === 'nome')).toEqual({ nome: 'nome', tipo: 'TEXT' });
  });

  it('confere o filtro e descarta o vazio', () => {
    expect(filtroLimpoFarmaerp(undefined)).toEqual({ filtro: null });
    expect(filtroLimpoFarmaerp({ promocao: false, categorias: [' ', ''] })).toEqual({ filtro: null });
    expect(filtroLimpoFarmaerp({ comEstoque: true, codigos: [' 10 ', '10', '11'] })).toEqual({ filtro: { comEstoque: true, codigos: ['10', '11'] } });
    expect(filtroLimpoFarmaerp({ codigos: 'x' })).toEqual({ erro: expect.stringMatching(/lista/) });
    expect(filtroLimpoFarmaerp({ codigos: Array.from({ length: MAX_CODIGOS_FILTRO_FARMAERP + 1 }, (_, i) => String(i)) })).toEqual({ erro: expect.stringMatching(/No máximo/) });
    expect(filtroLimpoFarmaerp([1])).toEqual({ erro: expect.any(String) });
  });

  it('promoção, estoque, categoria sem maiúsculas e códigos na ordem pedida', () => {
    const nomes = (f: Parameters<typeof aplicarFiltroFarmaerp>[1]) => aplicarFiltroFarmaerp(produtos, f).map((p) => p.nome);
    expect(nomes(null)).toEqual(['Dipirona', 'Soro', 'Gaze']);
    expect(nomes({ promocao: true })).toEqual(['Dipirona']);
    expect(nomes({ comEstoque: true })).toEqual(['Dipirona', 'Gaze']);
    expect(nomes({ categorias: ['HIGIENE'] })).toEqual(['Soro', 'Gaze']);
    // Código interno ou de barras (sem zeros à esquerda), na ordem da lista.
    expect(nomes({ codigos: ['12', '7891000100103', '10'] })).toEqual(['Gaze', 'Soro', 'Dipirona']);
    expect(nomes({ codigos: ['12', '10'], comEstoque: true, categorias: ['Analgésicos'] })).toEqual(['Dipirona']);
  });
});

describe('cliente do pedido no FarmaERP', () => {
  it('lê a resposta da busca: código, não achou ou fora do contrato', () => {
    expect(clienteDaRespostaFarmaerp({ customer: { code: '123', name: 'Maria' } })).toBe('123');
    expect(clienteDaRespostaFarmaerp({ customer: { code: 77 } })).toBe('77');
    expect(clienteDaRespostaFarmaerp({ customer: null })).toBeNull();
    expect(clienteDaRespostaFarmaerp({})).toBeUndefined();
    expect(clienteDaRespostaFarmaerp({ customer: { code: '' } })).toBeUndefined();
    expect(clienteDaRespostaFarmaerp({ customer: { code: 'a b' } })).toBeUndefined();
    expect(clienteDaRespostaFarmaerp(null)).toBeUndefined();
  });

  it('lê os endereços do cadastro para a loja', () => {
    const r = enderecosDaRespostaFarmaerp({
      customer: {
        code: '1',
        addresses: [
          { label: 'home', postal_code: '82115000', street: 'Avenida Fredolin Wolf', number: '1234', complement: 'Apto 12', district: 'Pilarzinho', city: 'Curitiba', state: 'pr', reference: 'perto do mercado' },
          { street: 'Rua B', number: 'S/N', city: 'Curitiba', state: 'XX', postal_code: '1' },
          { street: 'Rua C', number: null, city: 'Curitiba', district: 'Centro' },
          { street: 'Avenida Fredolin Wolf', number: '1234', postal_code: '82115-000', complement: 'Apto 12', reference: 'perto do mercado', city: 'Curitiba' },
          { street: '', city: 'Curitiba' },
          'lixo',
        ],
      },
    });
    expect(r).toEqual([
      { cep: '82115000', rua: 'Avenida Fredolin Wolf', numero: '1234', semNumero: false, complemento: 'Apto 12. perto do mercado', bairro: 'Pilarzinho', cidade: 'Curitiba', uf: 'PR' },
      { cep: '', rua: 'Rua B', numero: '', semNumero: true, complemento: '', bairro: '', cidade: 'Curitiba', uf: '' },
      { cep: '', rua: 'Rua C', numero: '', semNumero: true, complemento: '', bairro: 'Centro', cidade: 'Curitiba', uf: '' },
    ]);
    expect(enderecosDaRespostaFarmaerp({ customer: null })).toEqual([]);
    expect(enderecosDaRespostaFarmaerp({ customer: { code: '1' } })).toEqual([]);
    const muitos = Array.from({ length: 15 }, (_, i) => ({ street: 'Rua ' + i, number: String(i), city: 'X' }));
    expect(enderecosDaRespostaFarmaerp({ customer: { addresses: muitos } })).toHaveLength(10);
  });

  it('CPF só com dígitos válidos', () => {
    expect(cpfDoCliente('529.982.247-25')).toBe('52998224725');
    expect(cpfDoCliente('111.111.111-11')).toBeNull();
    expect(cpfDoCliente('11.222.333/0001-81')).toBeNull();
    expect(cpfDoCliente('')).toBeNull();
  });

  it('o pedido leva o código achado, se achou, e o endereço em partes para o cadastro', () => {
    const base = { numero: 5, modalidade: 'ENTREGA', observacao: '', pagamento: 'PIX', trocoParaCentavos: null, taxaCentavos: 0, descontoCentavos: 0, clienteNome: 'Maria', clienteDocumento: '52998224725', clienteTelefone: '43999998888', itens: [] };
    const endereco = { cep: '86160000', rua: 'Rua A', numero: '', semNumero: true, complemento: '', bairro: 'Centro', cidade: 'Porecatu', uf: 'pr' };
    const achou = pedidoParaFarmaerp({ ...base, endereco, clienteFarmaerp: { busca: 'ENCONTRADO', codigo: '321', em: 'x' } }, 'new');
    expect(achou.customer).toEqual({
      name: 'Maria', document: '52998224725', phone: '43999998888', email: null, code: '321', found: true,
      address: { postal_code: '86160000', street: 'Rua A', number: null, complement: null, district: 'Centro', city: 'Porecatu', state: 'PR' },
    });
    const novo = pedidoParaFarmaerp({ ...base, modalidade: 'RETIRADA', endereco: null, clienteFarmaerp: { busca: 'NAO_ENCONTRADO', codigo: null, em: 'x' } }, 'new');
    expect(novo.customer).toMatchObject({ code: null, found: false });
    expect(novo.customer).not.toHaveProperty('address');
    expect(pedidoParaFarmaerp({ ...base, endereco: null }, 'new').customer).toMatchObject({ code: null, found: null });
    expect(pedidoParaFarmaerp({ ...base, endereco: null, clienteFarmaerp: { busca: 'FALHOU', codigo: null, em: 'x' } }, 'new').customer.found).toBeNull();
  });
});

describe('problema da entrega para o FarmaERP', () => {
  const linha = { problema: 'ADDRESS_NOT_FOUND', chamadaId: null, canceladoEm: null, situacao: 'PENDENTE' };
  it('vale só enquanto a entrega espera', () => {
    expect(problemaAtualFarmaerp(linha)).toBe('ADDRESS_NOT_FOUND');
    expect(problemaAtualFarmaerp({ ...linha, chamadaId: 'c' })).toBeNull();
    expect(problemaAtualFarmaerp({ ...linha, canceladoEm: new Date() })).toBeNull();
    expect(problemaAtualFarmaerp({ ...linha, situacao: 'IGNORADO' })).toBeNull();
    expect(problemaAtualFarmaerp({ ...linha, problema: 'OUTRO' })).toBeNull();
  });
  it('diz quem corrige e como', () => {
    expect(problemaParaFarmaerp('ADDRESS_NOT_FOUND')).toMatchObject({ code: 'ADDRESS_NOT_FOUND', fixed_in: 'farmaerp' });
    expect(problemaParaFarmaerp('ADDRESS_NOT_FOUND', 'x')).not.toHaveProperty('detail');
    expect(problemaParaFarmaerp('STORE_ORIGIN_MISSING').fixed_in).toBe('flow');
    expect(problemaParaFarmaerp('CALL_FAILED', 'Agendamento inválido.')).toMatchObject({ fixed_in: 'flow', detail: 'Agendamento inválido.' });
  });
  it('confere o endereço corrigido', () => {
    expect(problemaNoEnderecoCorrigidoFarmaerp(null)).toBe('INVALID_BODY');
    expect(problemaNoEnderecoCorrigidoFarmaerp({ address: 'Rua' })).toBe('INVALID_ADDRESS');
    expect(problemaNoEnderecoCorrigidoFarmaerp({ address: 'x'.repeat(301) })).toBe('INVALID_ADDRESS');
    expect(problemaNoEnderecoCorrigidoFarmaerp({ address: 'Rua A, 10, Centro, Curitiba, PR' })).toBeNull();
  });
});
