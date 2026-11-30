-- O caixa do FarmaERP passa a mandar o andamento dos pedidos.
ALTER TABLE "integracoes_farmaerp" ADD COLUMN "pedidos_andamento_desde" TIMESTAMP(3);
