"""Read raw EA JSON with Python, preserving all match evidence for the bot."""
import json
import sys
import urllib.error
import urllib.request

try:
    spec = json.load(sys.stdin)
    request = urllib.request.Request(spec['url'], headers=spec['headers'])
    with urllib.request.urlopen(request, timeout=25) as response:
        body = json.load(response)
    print(json.dumps({'data': body}))
except urllib.error.HTTPError as error:
    print(json.dumps({'status': error.code}))
    sys.exit(1)
except Exception:
    print(json.dumps({'error': 'Python EA request failed'}))
    sys.exit(1)
