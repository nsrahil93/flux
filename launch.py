"""Open the private Flux preview on this computer with local access by consent."""
import hashlib
import http.client
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import webbrowser

os.chdir(Path(__file__).resolve().parent)
root = Path.cwd().parent
node = root / 'Runtime' / 'node'
storage = root / 'PreviewData' / 'workspace'
identity = hashlib.sha256(os.fsencode(root)).hexdigest()
port = 4879
url = f'http://127.0.0.1:{port}/'
os.environ.update(HARNESS_ENABLE_MODELS='0',HARNESS_PORT=str(port),
                  HARNESS_DATA_DIR=str(storage),FLUX_PRIVATE_COPY=identity,HARNESS_PYTHON=sys.executable)
for key in ('OPENROUTER_API_KEY','OLLAMA_HOST','HARNESS_DEV','NODE_OPTIONS','NODE_PATH'):
    os.environ.pop(key,None)

def check():
    conn = http.client.HTTPConnection('127.0.0.1',port,timeout=1)
    try:
        conn.request('GET','/api/health')
        response = conn.getresponse()
        data = json.loads(response.read(1024))
        pid = data.get('pid')
        if (response.status == 200 and data.get('workspace') == 'flux-workspace'
                and data.get('preview') == identity and data.get('modelsEnabled') is False and type(pid) is int and pid > 0):
            return pid
    except ConnectionRefusedError:
        return None
    except (OSError, http.client.HTTPException, ValueError, AttributeError):
        pass
    finally:
        conn.close()
    raise SystemExit('Flux cannot use port 4879. Nothing else was stopped.')

def show():
    print('Flux private Mac preview. Local only. Open',url)
    if '--no-open' not in sys.argv and '--check' not in sys.argv:
        webbrowser.open(url)

if __name__ == '__main__':
    required = ('web/local.html','web/local.js','web/local.css','server/lmStudio.js','server/workspace.js', 'web/index.html', 'dist/studio.js', 'web/room.js', 'server/room.js')
    if not all(Path(filename).is_file() for filename in required) or not any(Path(d,'node_modules/express').is_dir() for d in ('.','..')):
        raise SystemExit('Flux needs the complete app folder. No files were installed.')
    if not node.is_file() or not os.access(node,os.X_OK):
        raise SystemExit('Keep the included Runtime beside the Workspace folder.')
    for folder in (storage.parent,storage):
        if folder.is_symlink() or folder.resolve() != folder:
            raise SystemExit('Use a real preview folder inside this copy.')
    for suffix in ('','-wal','-shm','-journal'):
        file = storage / ('harness.db'+suffix)
        if file.is_symlink() or (file.exists() and (not file.is_file() or file.stat().st_nlink != 1)):
            raise SystemExit('Use an isolated preview database without file links.')
    if check():
        print('Flux is already running.')
        show()
        raise SystemExit(0)
    child = subprocess.Popen([str(node),'server/workspace.js'])
    try:
        for _ in range(100):
            if child.poll() is not None:
                raise SystemExit('Flux did not start. Check the message above.')
            if check() == child.pid:
                break
            time.sleep(.1)
        else:
            raise SystemExit('Flux could not verify the preview.')
        show()
        if '--check' not in sys.argv:
            print('Keep this window open. Press Control+C here to stop Flux.')
            child.wait()
    except KeyboardInterrupt:
        pass
    finally:
        if child.poll() is None:
            child.terminate()
            child.wait()
