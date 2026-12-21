# Ludo Arena (nome provisório)

Ludo com dado justo e cartas que só se ganham jogando. Dá pra jogar no mesmo aparelho ou online, cada um no seu celular.

## Arquivos

| Arquivo | O que é |
| --- | --- |
| `index.html` | O jogo (tela) |
| `rules.js` | Regras do jogo, sem tela. Usado pela página, pelo servidor e pelos testes |
| `ai.js` | Bots (fácil, médio, difícil) |
| `progress.js` | Perfil, conquistas e visuais (guardados no aparelho) |
| `server/server.js` | Servidor online: salas por código, bots, 10 s por jogada, dado verificável |
| `test/` | Testes automáticos (`npm test`) |
| `sim/` | Simuladores de equilíbrio (`npm run balance`, `npm run levels`) |
| `render.yaml` | Configuração pronta para o Render |

## Colocar online no Render (plano grátis)

1. **GitHub:** crie uma conta (se não tiver) e um repositório novo, por exemplo `ludo-arena`. Na página do repositório, clique em *uploading an existing file* e arraste **todos os arquivos e pastas** desta pasta. Confirme em *Commit changes*.
2. **Render:** crie uma conta em render.com (dá pra entrar com a conta do GitHub).
3. No painel do Render, clique em **New → Blueprint**, escolha o repositório `ludo-arena` e confirme. O Render lê o `render.yaml` e cria o serviço grátis sozinho.
   - Se preferir sem Blueprint: **New → Web Service**, escolha o repositório, *Build Command* `npm install`, *Start Command* `npm start`, *Instance Type* **Free**.
4. Espere o deploy terminar (alguns minutos). O Render mostra um endereço como `https://ludo-arena-xxxx.onrender.com`.
5. Abra esse endereço, toque em **Online com amigos**, escreva seu nome e **Criar sala**. Mande o link pelo botão do WhatsApp.

**Plano grátis:** o servidor dorme depois de 15 minutos sem ninguém jogando. O primeiro a abrir o link espera cerca de 1 minuto até ele acordar; durante a partida ele fica acordado.

## Como o online funciona

- O servidor roda as mesmas regras (`rules.js`) e é quem rola o dado; o celular só manda a jogada escolhida.
- Cada pessoa tem 10 segundos por jogada. Se o tempo acabar, o jogo completa sozinho o resto daquela vez (só rola e anda, sem gastar cartas); se a pessoa cair, o jogo joga por ela até ela voltar.
- Opção de baús de poder: pode ser ligada ou desligada em qualquer modo (Clássico ou Rápido).
- **Dado verificável:** no começo o servidor mostra um código lacrado (SHA-256 da semente do dado). No fim, revela a semente e a lista de jogadas; o navegador de cada jogador refaz a partida inteira e confere se deu exatamente igual.
- Reações são só as prontas (sem chat livre).

## Rodar no seu computador

```
npm install
npm start
```

Abra `http://localhost:8080`. Para testar o online com amigos usando seu computador, é preciso um túnel (ex.: Cloudflare Tunnel) que gere um endereço público.
