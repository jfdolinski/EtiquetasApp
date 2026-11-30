-- FarmaERP versão 2: nota autorizada e entrega baixada no caixa.
ALTER TABLE "pedidos_erp_entrega" ADD COLUMN "nota_autorizada_em" TIMESTAMP(3),
ADD COLUMN "baixada_em" TIMESTAMP(3);
