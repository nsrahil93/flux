"""Open the private Flux preview on this computer with local models disabled."""
import http.client
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import webbrowser

os.chdir(Path(__file__).resolve().parent)
port = 4893
url = f'http://127.0.0.1:{port}/'
os.environ.update(HARNESS_ENABLE_MODELS='0',HARNESS_PORT=str(port),
                  HARNESS_DATA_DIR=str(Path.cwd()/'data'),HARNESS_PYTHON=sys.executable)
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
                and data.get('modelsEnabled') is False and type(pid) is int and pid > 0):
            return pid
    except ConnectionRefusedError:
        return None
    except (OSError, http.client.HTTPException, ValueError, AttributeError):
        pass
    finally:
        conn.close()
    raise SystemExit('Flux cannot use port 4893. Nothing else was stopped.')

def show():
    print('Flux workspace. Review providers before starting. Open',url)
    if '--no-open' not in sys.argv and '--check' not in sys.argv:
        webbrowser.open(url)

if __name__ == '__main__':
    required = ('server/workspace.js', 'web/index.html', 'dist/studio.js', 'web/room.js', 'server/room.js')
    if not all(Path(filename).is_file() for filename in required) or not any(Path(d,'node_modules/express').is_dir() for d in ('.','..')):
        raise SystemExit('Flux needs the complete app folder. No files were installed.')
    if check():
        print('Flux is already running.')
        show()
        raise SystemExit(0)
    child = subprocess.Popen(['node','server/workspace.js'])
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
