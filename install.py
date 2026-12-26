"""Install a self-contained, per-user Recall zipapp. No pip, root or network."""
import argparse
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import zipfile

SRC = Path(__file__).resolve().parent
FILES = ['recall.py','adapters.py','memory.py','clients.py','evaluate.py']


def install():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--local',action='store_true', help='Also import ALL supported local agent sessions once')
    p.add_argument('--interactive',action='store_true', help='Offer local ingestion and interactive questions')
    a = p.parse_args()
    if sys.version_info < (3,10):
        sys.exit('Install Python 3.10 or newer and try again.')
    try:
        sqlite3.connect(':memory:').execute('CREATE VIRTUAL TABLE checkfts USING fts5(text)')
    except sqlite3.Error:
        sys.exit('Your Python installation needs SQLite with FTS5.')
    if os.name=='posix':
        os.umask(0o077)
    base = Path.home()/'.recall'
    base.mkdir(mode=0o700,exist_ok=True)
    app = base/'recall.pyz'
    if app.is_symlink() or (app.exists() and not zipfile.is_zipfile(app)):
        sys.exit('Unexpected installation target. Check '+str(app))
    with tempfile.TemporaryDirectory(dir=base) as tmp:
        candidate = Path(tmp)/'recall.pyz'
        with zipfile.ZipFile(candidate,'w',zipfile.ZIP_DEFLATED) as z:
            for f in FILES:
                z.write(SRC/f, '__main__.py' if f=='recall.py' else f)
        run = [sys.executable,str(candidate)]
        subprocess.run(run+['demo'],check=True,stdout=subprocess.DEVNULL)
        subprocess.run(run+['--vault',str(Path(tmp)/'clean.db'),'check'],check=True,stdout=subprocess.DEVNULL)
        os.replace(candidate,app)
    run = [sys.executable,str(app)]
    subprocess.run(run+['check'],check=True)
    print('Installed and smoke-tested',app,flush=True)
    subprocess.run(run+['discover'],check=True)
    print('Run python3 recall.py connect in the project for agent configuration. Use the installed path below for a portable setup.')
    print('  python3 "'+str(app)+'" connect')
    if a.local or (a.interactive and input('Import all detected local histories into this vault? [y/N] ').strip().lower() in ('y','yes')):
        subprocess.run(run+['sync','--local'],check=True)
        subprocess.run(run+['check'],check=True)
    if a.interactive:
        print('Enter keywords to search. Press Enter to exit.')
        while True:
            q = input('Recall > ').strip()
            if not q:
                break
            subprocess.run(run+['search','--',q],check=True)


if __name__=='__main__':
    install()
