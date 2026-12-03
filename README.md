# Viana e Moura — Painel de Metas & Retrato Executivo

Sistema web completo da Central de Vendas com autenticação por usuário, persistência em SQLite (`data/painel.db`), grade diária estilo Excel (`P` e `R`), cadastro de equipes/promotores, criação de meses por dias úteis, histórico de 17 meses e página de apresentação dinâmica (**Visualizar Retrato**).

## Pré-requisitos na VPS
- **Node.js 22+** (usa `node:sqlite` nativo, sem compilação C++) **ou** Docker + Docker Compose.
- Porta padrão: `3000` (configurável via variável `PORT`).

## Subir na VPS com Docker (Recomendado)
```bash
git clone https://github.com/Serphits-code/vianaemoura.git
cd vianaemoura
docker compose up -d --build
```
O volume `./data:/app/data` já utiliza o banco `data/painel.db` populado e garante persistência ao atualizar ou reiniciar o container.

## Subir na VPS diretamente com Node.js + PM2
```bash
git clone https://github.com/Serphits-code/vianaemoura.git
cd vianaemoura
npm install --omit=dev
npm start
# Ou com PM2:
pm2 start server.js --node-args="--no-warnings" --name vianaemoura-painel
pm2 save
```

## Colocar no Domínio com HTTPS (Nginx ou Caddy)
Aponte o domínio para o IP da VPS e faça proxy reverso para `http://127.0.0.1:3000`:
- O servidor já tem `app.set('trust proxy', 1)`, portanto os cookies de sessão se ajustam automaticamente para `Secure` em HTTPS.
- Exemplo com **Caddy** (SSL automático):
  ```
  painel.seudominio.com.br {
      reverse_proxy 127.0.0.1:3000
  }
  ```

## Usuários Iniciais Cadastrados
- `Maria`, `Allexia`, `Romario`, `Larissa`, `Eva`, `Berg`, `Aylla`, `William`, `Daniela`
- Gerenciamento completo (criar, editar senha/login e remover) disponível na aba **👤 Usuários** após o login.
