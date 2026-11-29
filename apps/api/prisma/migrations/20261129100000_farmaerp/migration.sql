-- AlterTable
ALTER TABLE "pedidos" ADD COLUMN     "erp_ack_em" TIMESTAMP(3),
ADD COLUMN     "erp_ack_status" TEXT,
ADD COLUMN     "erp_avisado_em" TIMESTAMP(3),
ADD COLUMN     "erp_orcamento" TEXT,
ADD COLUMN     "erp_resultado" TEXT;

-- AlterTable
ALTER TABLE "pedidos_erp_entrega" ADD COLUMN     "cancelado_em" TIMESTAMP(3),
ADD COLUMN     "externo_id" TEXT,
ADD COLUMN     "origem" TEXT NOT NULL DEFAULT 'CONSULTA',
ADD COLUMN     "preparado_em" TIMESTAMP(3),
ADD COLUMN     "webhook_estado" TEXT;

-- CreateTable
CREATE TABLE "integracoes_farmaerp" (
    "id" UUID NOT NULL,
    "empresa_id" UUID NOT NULL,
    "chave_hash" TEXT,
    "chave_cifrada" TEXT,
    "prefixo" TEXT,
    "chave_em" TIMESTAMP(3),
    "filial_id" TEXT,
    "api_url" TEXT,
    "chamar_automatico" BOOLEAN NOT NULL DEFAULT true,
    "pedidos_desde" TIMESTAMP(3),
    "proximo_numero" INTEGER NOT NULL DEFAULT 1,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "integracoes_farmaerp_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chamadas_farmaerp" (
    "id" UUID NOT NULL,
    "empresa_id" UUID,
    "metodo" TEXT NOT NULL,
    "rota" TEXT NOT NULL,
    "status" INTEGER NOT NULL,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chamadas_farmaerp_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "envios_farmaerp" (
    "id" UUID NOT NULL,
    "integracao_id" UUID NOT NULL,
    "evento" TEXT NOT NULL,
    "corpo" TEXT NOT NULL,
    "tentativas" INTEGER NOT NULL DEFAULT 0,
    "proxima_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "enviado_em" TIMESTAMP(3),
    "falhou_em" TIMESTAMP(3),
    "ultimo_status" INTEGER,
    "ultimo_erro" TEXT,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "envios_farmaerp_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "integracoes_farmaerp_empresa_id_key" ON "integracoes_farmaerp"("empresa_id");

-- CreateIndex
CREATE UNIQUE INDEX "integracoes_farmaerp_chave_hash_key" ON "integracoes_farmaerp"("chave_hash");

-- CreateIndex
CREATE INDEX "chamadas_farmaerp_empresa_id_criado_em_idx" ON "chamadas_farmaerp"("empresa_id", "criado_em");

-- CreateIndex
CREATE INDEX "chamadas_farmaerp_criado_em_idx" ON "chamadas_farmaerp"("criado_em");

-- CreateIndex
CREATE INDEX "envios_farmaerp_enviado_em_falhou_em_proxima_em_idx" ON "envios_farmaerp"("enviado_em", "falhou_em", "proxima_em");

-- CreateIndex
CREATE INDEX "envios_farmaerp_integracao_id_criado_em_idx" ON "envios_farmaerp"("integracao_id", "criado_em");

-- CreateIndex
CREATE INDEX "pedidos_erp_entrega_origem_preparado_em_idx" ON "pedidos_erp_entrega"("origem", "preparado_em");

-- CreateIndex
CREATE UNIQUE INDEX "pedidos_erp_entrega_empresa_id_externo_id_key" ON "pedidos_erp_entrega"("empresa_id", "externo_id");

-- AddForeignKey
ALTER TABLE "integracoes_farmaerp" ADD CONSTRAINT "integracoes_farmaerp_empresa_id_fkey" FOREIGN KEY ("empresa_id") REFERENCES "empresas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "envios_farmaerp" ADD CONSTRAINT "envios_farmaerp_integracao_id_fkey" FOREIGN KEY ("integracao_id") REFERENCES "integracoes_farmaerp"("id") ON DELETE CASCADE ON UPDATE CASCADE;
