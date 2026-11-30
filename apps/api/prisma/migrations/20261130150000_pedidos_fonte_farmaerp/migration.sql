-- Produtos da loja (Pedidos) de uma consulta SQL ou da API do FarmaERP.
ALTER TABLE "configuracoes_pedidos" ADD COLUMN "fonte" TEXT NOT NULL DEFAULT 'CONSULTA';
