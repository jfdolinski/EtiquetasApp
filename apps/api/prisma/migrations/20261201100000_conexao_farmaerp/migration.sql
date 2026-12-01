ALTER TYPE "TipoConexao" ADD VALUE 'FARMAERP';
ALTER TABLE "consultas_sql" ADD COLUMN "filtro_farmaerp" JSONB;
