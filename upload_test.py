import os
import urllib.request
import uuid

cookie_val = os.environ["ZIPSHARE_COOKIE"]
boundary = uuid.uuid4().hex
data = open("sample.txt", "rb").read()

body = (
    f"--{boundary}\r\n"
    'Content-Disposition: form-data; name="file"; filename="sample.txt"\r\n'
    "Content-Type: text/plain\r\n\r\n"
).encode("utf-8") + data + f"\r\n--{boundary}--\r\n".encode("utf-8")

req = urllib.request.Request(
    "http://localhost:8000/api/files",
    data=body,
    headers={
        "Content-Type": f"multipart/form-data; boundary={boundary}",
        "Cookie": f"zipshare_session={cookie_val}",
    },
    method="POST",
)

with urllib.request.urlopen(req) as resp:
    print(resp.status, resp.read().decode("utf-8"))