# ValeMind. · Escritório Virtual & Orquestração

Plataforma local do escritório virtual da **ValeMind** ([valemind.tech](https://valemind.tech/)) para gestão de **Portfólio Ativo** e **Laboratório**, orquestração da equipe fixa (**Sol 6.2** e **Carbon**) com verificação automática de saldo (5h e semanal), alocação sob demanda de **Estagiários** temporários, anexos de imagens/arquivos no plano e acesso direto às **Prévias de Design (Marketing)** e **Contratos (Jurídico)**.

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
- **Portfólio Ativo & Laboratório:** Organização clara entre sistemas em produção/clientes ativos (**Portfólio Ativo**) e descobertas, propostas comerciais, prévias e P&D (**Laboratório**).
- **Prévias & Contratos no Jogo:** Visualizador responsivo integrado para inspecionar prévias HTML/visuais de Marketing e ler/imprimir minutas e contratos do Jurídico.

## Desenvolvimento e Compilação

```sh
npm start
npm test
npm run build:windows
npm run test:windows
```
