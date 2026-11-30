-- Taxa de entrega separada da parte do entregador (percentual da taxa; espera e devolução seguem em reais).
ALTER TABLE "chamadas_entrega" ADD COLUMN "taxa_centavos" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "percentual_entregador" INTEGER NOT NULL DEFAULT 100;

-- Chamadas que já existem: 100 % e a taxa = o valor sem a espera e a volta (o que o entregador já recebia não muda).
-- Cancelada com taxa perdeu o valor original: fica com 0 (o relatório só soma a taxa das concluídas).
UPDATE "chamadas_entrega"
SET "taxa_centavos" = GREATEST(0, "valor_centavos" - "espera_centavos" - COALESCE(("devolucao"->>'valorCentavos')::int, 0))
WHERE NOT "cancelamento_pago";
