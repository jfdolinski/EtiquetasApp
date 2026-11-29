import { Module } from '@nestjs/common';
import { EntregasModule } from '../entregas/entregas.module';
import { ChaveFarmaerpGuard, ErpV1Controller, FarmaerpEmpresaController } from './farmaerp.controller';
import { FarmaerpService } from './farmaerp.service';

/** Integração com o FarmaERP (docs/FARMAERP.md): rotas /erp/v1, tela da chave e webhook. */
@Module({
  imports: [EntregasModule],
  controllers: [ErpV1Controller, FarmaerpEmpresaController],
  providers: [FarmaerpService, ChaveFarmaerpGuard],
})
export class FarmaerpModule {}
