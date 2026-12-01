import { Module } from '@nestjs/common';
import { ProdutosFarmaerpModule } from '../farmaerp/produtos.module';
import { AgentesController, AtivacaoAgenteController, ConexoesController } from './agentes.controller';
import { AgentesGateway } from './agentes.gateway';
import { AgentesService } from './agentes.service';
import { GoogleDriveService } from './google-drive.service';
import { ConexoesService } from './conexoes.service';

@Module({
  imports: [ProdutosFarmaerpModule],
  controllers: [AtivacaoAgenteController, AgentesController, ConexoesController],
  providers: [AgentesGateway, AgentesService, GoogleDriveService, ConexoesService],
  exports: [AgentesGateway, ConexoesService],
})
export class AgentesModule {}
