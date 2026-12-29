#!/bin/zsh
# Finder 双击启动，只运行临时模拟书库。
cd -- "${0:A:h}" || exit 1
export PATH="$HOME/.pnpm-global/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null || ! node -e 'process.exit(Number(process.versions.node.split(".")[0])===24?0:1)'; then
  nodes=("${NVM_DIR:-$HOME/.nvm}"/versions/node/v24.*/bin(N/nOn))
  if (( ${#nodes} )); then export PATH="$nodes[1]:$PATH"; fi
fi
if ! command -v pnpm >/dev/null || ! command -v node >/dev/null || ! command -v docker >/dev/null; then
  echo '预览环境还不完整，请检查本机 Node、pnpm 和 Docker。'
  exit 1
fi
if [[ "$(docker context inspect "$(docker context show)" --format '{{.Endpoints.docker.Host}}' 2>/dev/null)" != unix://* ]]; then
  echo '请选择本机 Docker 环境后再打开。'
  exit 1
fi
if ! docker --context "$(docker context show)" info >/dev/null 2>&1; then
  echo '正在打开 Docker…'
  open -a Docker || exit 1
  for i in {1..60}; do
    docker --context "$(docker context show)" info >/dev/null 2>&1 && break
    sleep 1
  done
fi
echo '正在准备绘本，稍后在新窗口点「登录」即可。关闭预览后，临时书库会清空。'
pnpm --silent run preview >/dev/null || {
  echo '预览未能启动，请检查 Docker 和 Chrome。'
  exit 1
}
