"""Prints the public key that update signatures are checked with, once Core and the desktop app agree on it."""
import base64
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CORE = 'crates/core/src/updates.rs'
DESKTOP = 'apps/desktop/src-tauri/tauri.conf.json'

def update_key():
    config = json.loads((ROOT/DESKTOP).read_text(encoding='utf-8'))
    box = base64.b64decode(config['plugins']['updater']['pubkey']).decode('utf-8')
    desktop = [line.strip() for line in box.splitlines() if line.strip() and not line.startswith('untrusted comment:')][0]
    # Spaces may be anywhere the Rust formatter puts them.
    found = re.search(r'\bUPDATE_PUBKEY\s*:\s*&\s*str\s*=\s*"([^"]+)"', (ROOT/CORE).read_text(encoding='utf-8'))
    if not found:
        raise ValueError(f'UPDATE_PUBKEY not found in {CORE}')
    if desktop != found.group(1):
        raise ValueError(f'Update keys differ: {DESKTOP} ({desktop}) and {CORE} ({found.group(1)})')
    return desktop

if __name__ == '__main__':
    print(update_key())
