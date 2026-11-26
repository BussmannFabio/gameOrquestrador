# Turno Zero

Jogo local de gestão de tokens para agentes. Escreva um pedido, envie a equipe em missão e acompanhe as entregas dos bonecos do Orca no escritório em pixel art.

## Jogar no Windows

Abra `Turno Zero.exe` com um duplo clique. O painel abre no navegador padrão. O executável leva o runtime e a interface embutidos. Mantenha a janela do Turno Zero aberta enquanto joga e feche-a para encerrar.

Para começar com dados fictícios, execute `.\Turno Zero.exe` com `--demo` pelo terminal (no PowerShell, `& '.\Turno Zero.exe' --demo`). Caso precise configurar a porta ou os caminhos das ferramentas, salve um arquivo `Turno Zero.env` ao lado do executável usando as mesmas variáveis da seção **Ajustes por máquina**.

## Gerenciar o escritório

O escritório acompanha a atividade dos agentes. Quem está trabalhando aparece à mesa, com uma tela animada. Agentes ociosos circulam pela sala e fazem pausas. A legenda mostra as contagens de trabalho, ociosidade, fila e atenção. Selecione um agente no cenário ou na lista da equipe para abrir sua ficha.

Execução, Gerência, Marketing, Jurídico e Contabilidade são funções do jogo. Nas missões, os personagens ocupam as salas conforme a tarefa. Salve um nome ou uma função na ficha para personalizar o personagem no seu navegador.

## Rodar depois de clonar

Requisitos: Git e **Node.js 22.9 ou superior**. O app roda em Windows, macOS e Linux. O modo treino funciona com Node apenas.

```sh
git clone URL_DO_REPOSITORIO
cd NOME_DO_REPOSITORIO
npm start
```

Abra [http://127.0.0.1:4321](http://127.0.0.1:4321). O servidor tem apenas dependências nativas do Node. No PowerShell, use `npm.cmd start` se a política de execução bloquear o script do npm, ou `node server.mjs` em qualquer plataforma.

Para simular uma missão com um único prompt ou jogar o treino de economia de tokens, execute `npm run demo`. Pare o servidor com Ctrl+C. Para os testes, execute `npm test`.

### Gerar o executável

No Windows com Node.js 24, rode:

```sh
npm ci
npm run build:windows
npm run test:windows
```

O arquivo `dist/Turno Zero.exe` pode ser colocado na Área de Trabalho ou enviado a outra pessoa. O executável é gerado para a arquitetura do Node usado na compilação. No GitHub, o workflow **Testes** gera um artefato Windows x64 disponível em **Actions**.

## Usar com seus próprios agentes

Tenha o Orca e a sua CLI instalados e configure ali as sessões do Codex e do Antigravity. Na **Base** ou em **Missões**, descreva o objetivo em um único prompt e clique em **Iniciar missão**. Exemplo: “Monte uma equipe de desenvolvimento, marketing, jurídico e contabilidade para organizar o Real Mercado, com até 120 mil tokens”.

Com o planejamento habilitado, o gerente escolhe as especialidades e despacha cada etapa quando seu plano é validado. Ao identificar um repositório Git registrado pelo nome, o jogo cria worktrees separados. Pedidos sem um projeto identificado usam pastas isoladas registradas no Orca. A missão fica na fila se o Orca estiver indisponível. Se o provedor pedir uma confirmação, o painel indica que a sessão aguarda no Orca.

O progresso e os resultados aparecem automaticamente. Cada agente produz um pequeno relatório no próprio workspace com o resumo e as verificações ou fontes disponíveis. As entregas concluídas rendem XP. A medalha **Eficiência** usa a medição registrada da missão quando todas as partes foram entregues dentro do orçamento. O jogo sugere um orçamento quando o prompt não menciona um.

Quando um executor encontra um impasse, a gerência tenta ajustar o plano com os resultados já disponíveis. Quando a gerência precisa de uma decisão ou de informações suas, a Base mostra a pergunta e o painel de Missões aceita a resposta para retomar a mesma missão. Se a sessão estiver aguardando no Orca, o aviso identifica o workspace e mostra a última mensagem disponível. Para um bloqueio antigo já encerrado, use o pedido como rascunho para revisá-lo antes de enviar uma nova missão.

### Planejar com um modelo forte e executar com modelos econômicos

Em `.env.local`, escolha o planejador padrão com `TURNO_ZERO_PLANNER_PROVIDER` (`codex` ou `antigravity`) e `TURNO_ZERO_PLANNER_MODEL`. Use `TURNO_ZERO_PLANNER_EFFORT` se o modelo aceitar níveis de raciocínio pelo Orca. Com Codex como padrão, defina `TURNO_ZERO_GEMINI_PLANNER_MODEL` para oferecer também Gemini no campo **Planejador** ao criar uma missão. Defina `TURNO_ZERO_CODEX_MODEL` para Desenvolvimento e Gerência e `TURNO_ZERO_ANTIGRAVITY_MODEL` para Marketing, Jurídico e Contabilidade. Confira os modelos disponíveis na conta de cada provedor.

A etapa de planejamento é ativada ao configurar um modelo de planejamento. O gerente pode despachar prévias, aguardar aprovação e então planejar a execução na mesma missão. Etapas dependentes que já estão autorizadas podem andar automaticamente. Em cada rodada, a meta indicativa do planejamento é de 15% do orçamento da missão, limitada a 12 mil tokens. O jogo soma o consumo de todas as rodadas no orçamento da missão. O cartão de cada etapa mostra o modelo selecionado.

## Ajustes por máquina

Copie `.env.example` para `.env.local` se precisar de caminhos ou porta diferentes. Os valores na tabela são os padrões da máquina que executa o servidor. Em Windows, o diretório pessoal equivale a `%USERPROFILE%`. Em macOS e Linux, equivale a `~`.

| Variável | Uso | Padrão |
| --- | --- | --- |
| `PORT` | Porta do servidor local | `4321` |
| `ORCA_BIN` | Executável do CLI do Orca | `orca` no Windows/macOS, `orca-ide` no Linux |
| `CODEX_HOME` | Diretório com `sessions` e `archived_sessions` ou com os próprios logs | `~/.codex` |
| `ANTIGRAVITY_DIR` | Diretório do Antigravity CLI | `~/.gemini/antigravity-cli` |
| `ANTIGRAVITY_APP_DIR` | Diretório do Antigravity App | `~/.gemini/antigravity` |
| `TURNO_ZERO_DATA_DIR` | Diretório de missões e pastas isoladas | `%LOCALAPPDATA%/Turno Zero` no Windows, `$XDG_DATA_HOME/Turno Zero` ou `~/.local/share/Turno Zero` nos demais |

Passe um caminho absoluto em cada variável. Se estiver no WSL ou em outra máquina, execute o servidor onde os logs existem ou aponte as variáveis para raízes locais acessíveis. O coletor não se conecta a hosts remotos do Orca.

## Como a contagem funciona

- **Orçamento de jogo** = entrada sem cache + saída. **Total processado** = orçamento + leituras de cache. Saída já inclui raciocínio quando o provedor o contabiliza nela. O limite da missão é uma meta, sem bloqueio na conta do provedor.
- Codex soma diferenças entre contadores cumulativos válidos de arquivos JSONL, separa cache da entrada e ignora repetições do mesmo total. Quando o total reinicia, passa a contar o novo trecho. Arquivos comprimidos e logs sem contadores ficam fora desta versão.
- Antigravity soma as métricas de cada resposta do modelo. Usa uma variante do transcript por conversa e identifica o workspace pelo histórico JSONL, pelo índice SQLite do CLI nas versões do Node com `node:sqlite` ou pela sessão-pai. Sessões sem caminho conhecido podem ficar fora da contagem da missão.
- A Central tem recortes de hoje, 7 ou 30 dias. Contadores podem aparecer com atraso após a gravação local do agente. A janela usa o fuso do servidor para separar dias.
- Os valores representam os contadores registrados pelas sessões. O jogo usa a medida de entrada sem cache e saída para avaliar o orçamento.
- As missões ficam no diretório local de dados e retomam após reabrir o jogo. O servidor atende em `127.0.0.1`. As sessões do Orca processam o pedido com o provedor configurado na máquina.

## Publicar o código no GitHub

Crie um repositório vazio no GitHub usando sua conta e execute na pasta do projeto.

```sh
git remote add origin URL_DO_REPOSITORIO
git push -u origin main
```

Compartilhe com seu amigo a URL e o README. Se o repositório for privado, adicione o usuário dele como colaborador. Caminhos específicos em `.env.local`, logins, logs e histórico do seu navegador não são necessários para o clone.

## Referências estudadas

| Repositório | Decisão aplicada aqui |
| --- | --- |
| [ccusage — Codex](https://github.com/ccusage/ccusage/blob/main/docs/guide/codex/index.md) | Ler registros locais, deduplicar sessões e expor cache separadamente. |
| [agy-token-stats](https://github.com/vikrant82/agy-token-stats) e [TokenUsageInsights](https://github.com/doggy8088/TokenUsageInsights/blob/main/README.en.md) | Usar os contadores nativos por resposta e reconhecer as duas raízes do Antigravity. |
| [Tokscale](https://github.com/junhoyeo/tokscale) | Visões por período e sessão. O placar vira histórico privado de entregas com orçamento. |
| [RTK](https://github.com/rtk-ai/rtk) | Priorizar busca direcionada, saída curta e check local. O app não instala hooks nem reescreve comandos. |
| [Orca](https://github.com/stablyai/orca/blob/main/skill-guides/orca-cli.md) | Consultar os worktrees pela CLI oficial e usar o Orca para operar os agentes. |

A implementação é independente desses projetos. O app não instala os repositórios como dependências.
