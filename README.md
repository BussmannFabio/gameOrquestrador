# ValeMind. · Escritório Virtual & Orquestração

Escritório virtual local da ValeMind com equipe de agentes, projetos, atividade e acervo. O menu lateral abre pelo botão **Menu**. A lateral de **Atividade** reúne alertas, perguntas do Orquestrador e respostas com acesso às entregas. Em telas menores, abra a lateral pelo botão **Atividade**.

## Executar no Windows

Abra `ValeMind.exe` com um duplo clique. O painel abre automaticamente no navegador padrão com modos **Claro** e **Escuro** integrados à identidade da ValeMind.

Para configurar caminhos locais ou porta customizada, salve um arquivo `ValeMind.env` ao lado do executável (veja `.env.example`).

## Arquitetura da Equipe e Acervo

- **Equipe Fixa Permanente (5 cadeiras):**
  - **Orquestrador** (Sala da Diretoria — opera com **Sol 6.2** `gpt-6.2-sol` ou **Carbon** `gemini-4-carbon-high`, liberando para escolha apenas quem possui saldo restante nas janelas de **5h** e **semanal**).
  - **Engenharia** (Sala Tech — bancada principal).
  - **Marketing & Design** (Estúdio Criativo).
  - **Jurídico & Compliance** (Biblioteca Jurídica).
  - **Contábil & Estratégia** (Sala de Reunião e Estratégia).
- **Estagiários Temporários:** Convocados na ilha de 4 estações da Sala Tech apenas durante a execução de tarefas e **dispensados automaticamente** ao final, preservando somente a documentação e os entregáveis no acervo.
- **Projetos e Laboratório.** Crie e edite cartões e mova-os entre **Em andamento** e **Laboratório** com o botão do cartão ou por arraste. Os projetos salvos conservam suas categorias. Selecione o projeto ao despachar uma demanda para vincular as entregas.
- **Prévias & Contratos no Jogo:** Visualizador responsivo integrado para inspecionar prévias HTML/visuais de Marketing e ler/imprimir minutas e contratos do Jurídico.

## Tarefas do ValeMind OS

Abra **Menu → Tarefas · ValeMind OS** e conecte sua conta. **Usar no briefing** copia o conteúdo da tarefa para uma demanda que você pode revisar antes de enviar. **Abrir no ValeMind OS** leva à tarefa no quadro da empresa. A conexão consulta tarefas e mantém a sessão em memória enquanto o jogo está aberto. A senha é usada somente para entrar na plataforma.

## Desenvolvimento e compilação

```sh
npm start
npm test
npm run build:windows
npm run test:windows
```
