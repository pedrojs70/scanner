#!/usr/bin/env bash
# Instala (ou atualiza) o vigia do Scanner de Estrutura num servidor Ubuntu 24.04.
# Uso, como root:  curl -fsSL https://scanner.myfoliotrack.co.uk/servidor/instalar.sh | bash
# Correr outra vez = atualizar (a configuração fica).
set -euo pipefail
SITE="${SITE:-https://scanner.myfoliotrack.co.uk}"
DIR=/opt/vigia
say() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
[ "$(id -u)" = 0 ] || { echo "Corre isto como root (entra com: ssh root@IP-DO-SERVIDOR)."; exit 1; }

say "1/6 · Atualizar o sistema (pode demorar 1–2 minutos)"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get -y -qq -o Dpkg::Options::=--force-confold upgrade >/dev/null

say "2/6 · Instalar o Node, a firewall e as atualizações automáticas"
apt-get -y -qq install nodejs curl ufw unattended-upgrades >/dev/null
NV=$(node -p 'process.versions.node.split(".")[0]')
[ "$NV" -ge 18 ] || { echo "O Node é antigo demais ($NV). Precisa de 18 ou mais."; exit 1; }
echo "Node $(node -v)"

# memória de reserva (swap) de 2 GB, para servidores pequenos (1 GB de RAM) — só se ainda não existir
if ! swapon --show | grep -q .; then
  echo "A criar 2 GB de memória de reserva (swap)…"
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  sysctl -q vm.swappiness=20; echo 'vm.swappiness=20' > /etc/sysctl.d/99-vigia.conf
fi
free -h | head -2

say "3/6 · Utilizador e pasta do vigia"
id vigia >/dev/null 2>&1 || useradd --system --home "$DIR" --shell /usr/sbin/nologin vigia
mkdir -p "$DIR"
curl -fsSL "$SITE/servidor/vigia.js?t=$(date +%s)" -o "$DIR/vigia-novo.js"
node --check "$DIR/vigia-novo.js"
mv "$DIR/vigia-novo.js" "$DIR/vigia.js"

say "4/6 · Configuração (chave da tua conta)"
if [ ! -s "$DIR/config.json" ]; then
  echo "Na app: Alertas → “Vigia no servidor” → 📋 Copiar configuração do servidor."
  echo "Cola essa linha aqui e carrega Enter:"
  read -r LINHA < /dev/tty
  printf '%s\n' "$LINHA" > "$DIR/config-novo.json"
  if ! node -e 'const c=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); if(!c.chave||!c.motor) process.exit(1)' "$DIR/config-novo.json"; then
    rm -f "$DIR/config-novo.json"; echo "Essa linha não parece a configuração da app. Copia de novo e corre o comando outra vez."; exit 1
  fi
  mv "$DIR/config-novo.json" "$DIR/config.json"
else
  echo "Já existe — mantenho a configuração atual (para trocar: rm $DIR/config.json e corre isto outra vez)."
fi
chown -R vigia:vigia "$DIR"; chmod 700 "$DIR"; chmod 600 "$DIR/config.json"

say "5/6 · Serviço (arranca sozinho e reinicia se cair)"
cat > /etc/systemd/system/vigia.service <<'EOF'
[Unit]
Description=Vigia do Scanner de Estrutura
After=network-online.target
Wants=network-online.target

[Service]
User=vigia
WorkingDirectory=/opt/vigia
ExecStart=/usr/bin/node --no-warnings /opt/vigia/vigia.js
Restart=always
RestartSec=30
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=/opt/vigia

[Install]
WantedBy=multi-user.target
EOF
cat > /usr/local/bin/vigia <<'EOF'
#!/usr/bin/env bash
# atalhos do vigia: estado · registo · parar · ligar · testar · atualizar
case "${1:-estado}" in
  estado)    systemctl is-active --quiet vigia && echo "🟢 o vigia está a correr" || echo "🔴 o vigia está parado"; journalctl -u vigia -n 3 --no-pager -o cat ;;
  registo)   journalctl -u vigia -n "${2:-30}" --no-pager -o cat ;;
  parar)     systemctl stop vigia; systemctl disable --quiet vigia; echo "parado (não volta a arrancar sozinho). O vigia do Google, se estiver instalado, assume em ~15 min." ;;
  ligar)     systemctl enable --quiet vigia; systemctl start vigia; echo "ligado" ;;
  testar)    sudo -u vigia /usr/bin/node --no-warnings /opt/vigia/vigia.js testar ;;
  atualizar) curl -fsSL "https://scanner.myfoliotrack.co.uk/servidor/instalar.sh?t=$(date +%s)" | bash ;;
  *)         echo "uso: vigia estado | registo [n] | parar | ligar | testar | atualizar" ;;
esac
EOF
chmod 755 /usr/local/bin/vigia
systemctl daemon-reload
systemctl enable --quiet vigia
systemctl restart vigia

say "6/6 · Segurança: firewall (só a porta do SSH) e atualizações de segurança automáticas"
ufw allow OpenSSH >/dev/null
ufw --force enable >/dev/null
printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' > /etc/apt/apt.conf.d/20auto-upgrades
echo "ok"

say "Teste: mensagem para o teu Telegram"
sudo -u vigia /usr/bin/node --no-warnings "$DIR/vigia.js" testar || echo "⚠ o teste falhou — vê a mensagem acima."
sleep 3
say "Pronto. Estado atual:"
vigia estado
echo
echo "Comandos úteis: vigia estado · vigia registo · vigia parar · vigia ligar · vigia atualizar"
