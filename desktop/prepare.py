"""Build time only. Runtime never downloads models."""
import hashlib
from pathlib import Path
from urllib.request import urlopen

def prepare():
    dest = Path(__file__).parent/'model'
    dest.mkdir(exist_ok=True)
    files = {
        'onnx/model_quantized.onnx':'afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1',
        'tokenizer.json':'da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0',
    }
    for name, expected in files.items():
        path = dest/Path(name).name
        if not path.exists() or hashlib.sha256(path.read_bytes()).hexdigest()!=expected:
            with urlopen('https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/main/'+name,timeout=180) as response:
                data = response.read()
            if hashlib.sha256(data).hexdigest()!=expected:
                raise RuntimeError('Model digest mismatch for '+name)
            path.write_bytes(data)
        print('Verified',path.name)

if __name__=='__main__':
    prepare()
