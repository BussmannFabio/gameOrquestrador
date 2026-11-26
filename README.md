# Turno Zero

Jogo local de gestão de tokens para agentes de programação. Explore o escritório em pixel art, acompanhe os bonecos das suas sessões do Orca e conclua missões dentro de um orçamento.

## Jogar no Windows

Abra `Turno Zero.exe` com um duplo clique. O painel abre no navegador padrão. O executável leva o runtime e a interface embutidos. Mantenha a janela do Turno Zero aberta enquanto joga e feche-a para encerrar.

Para começar com dados fictícios, execute `.\Turno Zero.exe` com `--demo` pelo terminal (no PowerShell, `& '.\Turno Zero.exe' --demo`). Caso precise configurar a porta ou os caminhos das ferramentas, salve um arquivo `Turno Zero.env` ao lado do executável usando as mesmas variáveis da seção **Ajustes por máquina**.

## Explorar o escritório

No cenário, use as setas para andar, Espaço para pular, ↓ para descer de uma plataforma e E para abrir a ficha de um boneco próximo. Os controles na tela também funcionam por toque. Clique em um boneco ou no cartão da equipe para identificá-lo.

**Gerência, Execução, Marketing e Jurídico** são funções do jogo. A distribuição inicial usa o nome da sessão e do worktree e ocupa as salas disponíveis com os demais agentes. Salve um nome e uma função na ficha para mover o agente de sala. A personalização fica neste navegador. A ficha continua mostrando o provedor, o worktree e o estado detectado no Orca.

## Rodar depois de clonar

Requisitos: Git e **Node.js 22.9 ou superior**. O app roda em Windows, macOS e Linux. O modo treino funciona com Node apenas.

```sh
git clone URL_DO_REPOSITORIO
cd NOME_DO_REPOSITORIO
npm start
```

Abra [http://127.0.0.1:4321](http://127.0.0.1:4321). Use sempre o mesmo endereço e porta para manter o acesso às missões salvas naquele navegador. O servidor tem apenas dependências nativas do Node. No PowerShell, use `npm.cmd start` se a política de execução bloquear o script do npm, ou `node server.mjs` em qualquer plataforma.

Para jogar sem ler dados de agentes, execute `npm run demo` e abra **Treino**. Pare o servidor com Ctrl+C. Para os testes, execute `npm test`.

### Gerar o executável

No Windows com Node.js 24, rode:

```sh
npm ci
npm run build:windows
npm run test:windows
```

O arquivo `dist/Turno Zero.exe` pode ser colocado na Área de Trabalho ou enviado a outra pessoa. O executável é gerado para a arquitetura do Node usado na compilação. No GitHub, o workflow **Testes** gera um artefato Windows x64 disponível em **Actions**.

## Usar com seus próprios agentes

1. Abra o Orca e deixe o comando dele no PATH. Para conferir, rode `orca worktree ps --json` no Windows ou macOS. No Linux, o padrão do app é `orca-ide`. O painel aproveita os worktrees conhecidos pelos logs quando o Orca está fechado ou ausente.
2. Use o Codex com seu login e o Antigravity com sua conta Google. Depois de um turno com telemetria, a **Central** mostra os contadores. O Turno Zero usa arquivos locais e não pede login, API key ou assinatura adicional.
3. Em **Missões**, selecione o worktree ou informe seu caminho absoluto. Escolha um orçamento, um objetivo verificável e, se tiver, o consumo de uma entrega anterior de escopo parecido. Crie a missão **antes** do primeiro turno que quer medir.
4. Prepare uma ordem direcionada ou ampla, copie e cole no agente pelo Orca. Na validação você pode executar o check no terminal sem passar o log inteiro por um modelo. Registre uma evidência curta a cada etapa. Ao final, confirme a revisão atual (por exemplo, o hash do Git) e o uso atribuído.
5. Se uma sessão aparecer sem worktree, use **Vincular sessões** depois do primeiro turno. A lista mostra os extremos do ID da conversa para conferência. Só contam eventos a partir do início da missão, inclusive de sessões já abertas. Use um worktree dedicado durante a missão para evitar incluir trabalho paralelo.

A medalha **Eficiência** exige entrega aprovada dentro do orçamento e consumo inferior à referência informada. **No orçamento** registra a vitória pelo limite da missão. Entregas aprovadas acima do limite continuam no histórico. Se uma correção produzir outra revisão, reabra a validação. O check local mantém o custo de IA em zero nessa etapa.

## Ajustes por máquina

Copie `.env.example` para `.env.local` se precisar de caminhos ou porta diferentes. Os valores na tabela são os padrões da máquina que executa o servidor. Em Windows, o diretório pessoal equivale a `%USERPROFILE%`. Em macOS e Linux, equivale a `~`.

| Variável | Uso | Padrão |
| --- | --- | --- |
| `PORT` | Porta do servidor local | `4321` |
| `ORCA_BIN` | Executável do CLI do Orca | `orca` no Windows/macOS, `orca-ide` no Linux |
| `CODEX_HOME` | Diretório com `sessions` e `archived_sessions` ou com os próprios logs | `~/.codex` |
| `ANTIGRAVITY_DIR` | Diretório do Antigravity CLI | `~/.gemini/antigravity-cli` |
| `ANTIGRAVITY_APP_DIR` | Diretório do Antigravity App | `~/.gemini/antigravity` |

Passe um caminho absoluto em cada variável. Se estiver no WSL ou em outra máquina, execute o servidor onde os logs existem ou aponte as variáveis para raízes locais acessíveis. O coletor não se conecta a hosts remotos do Orca.

## Como a contagem funciona

- **Orçamento de jogo** = entrada sem cache + saída. **Total processado** = orçamento + leituras de cache. Saída já inclui raciocínio quando o provedor o contabiliza nela. O limite da missão é uma meta, sem bloqueio na conta do provedor.
- Codex soma diferenças entre contadores cumulativos válidos de arquivos JSONL, separa cache da entrada e ignora repetições do mesmo total. Quando o total reinicia, passa a contar o novo trecho. Arquivos comprimidos e logs sem contadores ficam fora desta versão.
- Antigravity soma as métricas de cada resposta do modelo. Usa uma variante do transcript por conversa. O histórico do CLI ou o pai conhecido fornece o caminho quando disponível. A vinculação manual cobre sessões sem caminho. Gemini CLI independente, conversas remotas e arquivos sem métricas ficam fora desta versão.
- A Central tem recortes de hoje, 7 ou 30 dias. A coleta da missão acompanha até 30 dias. Contadores podem aparecer com atraso após a gravação local do agente. A janela usa o fuso do servidor para separar dias.
- Os valores representam uso registrado e comparação com uma referência escolhida. A Central não calcula cobrança, créditos, percentual de limite do plano ou economia em dinheiro.
- O servidor lê os arquivos e retorna contadores, metadados de sessão e nomes ou caminhos de worktrees para a interface. O navegador armazena as missões localmente. O servidor escuta apenas em `127.0.0.1` e não envia logs ou métricas pela internet.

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
