#!/usr/bin/env bash
# Installs VMD Lab on the Mac from the tgz saved out of the project thread.
#   bash INSTALL.sh ~/Downloads/vmd-lab-20261211.tgz
set -euo pipefail
TGZ="${1:?give the path to vmd-lab-20261211.tgz}"
DEST=~/Desktop/Code/MIP662_practice_tool
mkdir -p "$DEST"
if [ -d "$DEST/vmd-lab" ]; then mv "$DEST/vmd-lab" "$DEST/vmd-lab_backup_$(date +%Y%m%d%H%M%S)"; fi
tar -xzf "$TGZ" -C "$DEST"
cd "$DEST/vmd-lab"
NODE=node
command -v node >/dev/null || NODE='ELECTRON_RUN_AS_NODE=1 "/Applications/Visual Studio Code.app/Contents/MacOS/Code"'
eval "$NODE tests/run.mjs" | tail -3
bash tools/make_app.sh
echo "Start it with:  cd $DEST/vmd-lab && $NODE serve.mjs   then open http://localhost:8006/"
