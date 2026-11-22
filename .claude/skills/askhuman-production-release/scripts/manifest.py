import argparse
import hashlib
import json
from pathlib import Path


def load(path):
    data = Path(path).read_bytes()
    encoding = 'utf-16' if data.startswith((b'\xff\xfe', b'\xfe\xff')) else 'utf-8-sig'
    return json.loads(data.decode(encoding))


def digest(data, algorithm='sha256'):
    return hashlib.new(algorithm, data).hexdigest()


parser = argparse.ArgumentParser(description='Verify Vercel dry-run files and compare a reviewed manifest.')
parser.add_argument('--root', required=True)
parser.add_argument('--dry-run', required=True)
parser.add_argument('--baseline')
args = parser.parse_args()
try:
    root = Path(args.root).resolve(strict=True)
    dry = load(args.dry_run)
    if Path(dry['basePath']).resolve(strict=True) != root:
        raise ValueError('A raiz não corresponde ao dry-run.')
    files = dry['files']
    if not isinstance(files, list) or len(files) != dry['fileCount'] or not files:
        raise ValueError('Lista de arquivos incompleta.')
    manifest = {}
    for item in files:
        name = item['path']
        path = Path(name)
        if not isinstance(name, str) or path.is_absolute() or '..' in path.parts or name in manifest:
            raise ValueError('Caminho inválido ou duplicado.')
        candidate = root / path
        if any(part.is_symlink() for part in [candidate, *list(candidate.parents)[:len(path.parts)-1]]):
            raise ValueError('Links simbólicos exigem revisão manual.')
        resolved = candidate.resolve(strict=True)
        if not resolved.is_relative_to(root) or not resolved.is_file():
            raise ValueError('Arquivo fora da raiz ou inválido.')
        data = resolved.read_bytes()
        if len(data) != item['size'] or digest(data, 'sha1') != item['sha']:
            raise ValueError('Arquivo mudou desde o dry-run: ' + name)
        manifest[name] = digest(data)
    manifest = dict(sorted(manifest.items()))
    result = {'files': manifest, 'sha256': digest(json.dumps(manifest, ensure_ascii=False, separators=(',', ':')).encode())}
    if args.baseline:
        previous = load(args.baseline)['files']
        if not isinstance(previous, dict):
            raise ValueError('Manifesto anterior inválido.')
        result['changes'] = {
            'added': sorted(manifest.keys() - previous.keys()),
            'removed': sorted(previous.keys() - manifest.keys()),
            'changed': sorted(name for name in manifest.keys() & previous.keys() if manifest[name] != previous[name]),
        }
    print(json.dumps(result, ensure_ascii=False, indent=2))
except (OSError, KeyError, TypeError, ValueError) as error:
    parser.exit(1, 'Falha ao verificar manifesto: ' + str(error) + '\n')
