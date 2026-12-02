-- Busca do CPF do cliente no cadastro do FarmaERP, feita ao gravar o pedido da loja.
ALTER TABLE "pedidos" ADD COLUMN "cliente_farmaerp" JSONB;
