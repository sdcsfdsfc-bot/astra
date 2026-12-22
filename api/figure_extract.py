"""Convert a signed-in user's cropped image into editable geometry."""

import io
import json
import math
import os
import re
import sys
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from xml.etree import ElementTree

from PIL import Image, UnidentifiedImageError

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "vendor"))

MAX_BYTES = 2_000_000
MAX_EDGE = 1900
MAX_ELEMENTS = 120
MAX_PATH_POINTS = 400
NUMBER = r"[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?"
SVG_TOKEN = re.compile(rf"[MLZmlz]|{NUMBER}")
TRANSLATE = re.compile(rf"translate\(\s*({NUMBER})[ ,]+({NUMBER})\s*\)")
IMAGE_FORMATS = {"image/png": "PNG", "image/jpeg": "JPEG"}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def account_status(headers):
    cookie = re.search(r"(?:^|;\s*)__Host-astra-access=([\w.~\-]{1,3500})(?:;|$)", headers.get("Cookie", ""), re.ASCII)
    account = headers.get("X-Astra-Account", "")
    if not cookie or not account:
        return 401
    origin = os.environ.get("SUPABASE_URL", "").rstrip("/")
    key = os.environ.get("SUPABASE_PUBLISHABLE_KEY", "")
    if not re.fullmatch(r"https://[a-z0-9-]+\.supabase\.co", origin) or not key.startswith("sb_publishable_"):
        return 503
    request = Request(origin + "/auth/v1/user", headers={
        "apikey": key, "Authorization": "Bearer " + cookie.group(1),
    })
    try:
        with build_opener(NoRedirect).open(request, timeout=8) as response:
            user = json.load(response)
    except HTTPError as error:
        return 401 if error.code in (401, 403) else 503
    except (URLError, TimeoutError, ValueError):
        return 503
    if not user.get("email"):
        return 401
    return 200 if user.get("id") == account else 409


def prepare_image(data, content_type):
    with Image.open(io.BytesIO(data), formats=list(IMAGE_FORMATS.values())) as source:
        if source.format != IMAGE_FORMATS[content_type] or not all(1 <= side <= MAX_EDGE for side in source.size):
            raise ValueError("Unsupported crop")
        source = source.convert("RGBA")
        background = Image.new("RGBA", source.size, "white")
        background.alpha_composite(source)
        return background.convert("RGB")


def extract_lines(image):
    import cv2
    from diagram2drawio import extract

    cv2.setNumThreads(1)
    image.thumbnail((1200, 1200))
    with TemporaryDirectory() as path:
        filename = Path(path) / "crop.png"
        image.save(filename)
        diagram = extract(filename, enable_ocr=False)

    nodes = [
        {"id": node.id, "shape": node.shape.value, "x": node.x, "y": node.y,
         "w": node.w, "h": node.h, "polygon": node.polygon}
        for node in diagram.nodes[:MAX_ELEMENTS]
    ]
    edges = [
        {"points": edge.points, "start": edge.has_arrowhead_source, "end": edge.has_arrowhead_target}
        for edge in diagram.edges[:MAX_ELEMENTS]
        if 2 <= len(edge.points) <= MAX_PATH_POINTS
    ]
    return {"nodes": nodes, "edges": edges}


def polygon_paths(path):
    """Read the moveto/lineto/close path commands emitted in VTracer polygon mode."""
    offset = (0.0, 0.0)
    transform = path.get("transform")
    if transform:
        translated = TRANSLATE.fullmatch(transform)
        if not translated:
            return
        offset = tuple(map(float, translated.groups()))
    commands = iter(SVG_TOKEN.findall(path.get("d", "")))
    current = (0.0, 0.0)
    points = []
    pen = None
    for token in commands:
        if token in ("Z", "z"):
            if len(points) >= 3:
                yield points + [points[0]]
                current = (points[0][0] - offset[0], points[0][1] - offset[1])
            points = []
            pen = None
            continue
        if token in ("M", "m", "L", "l"):
            pen = token
            token = next(commands, None)
        try:
            x, y = float(token), float(next(commands, None))
        except (TypeError, ValueError):
            return
        if pen in ("m", "l"):
            x, y = x + current[0], y + current[1]
        if not pen or not all(math.isfinite(n) for n in (x, y)):
            return
        if pen in ("M", "m"):
            if len(points) >= 2:
                yield points
            points = []
            pen = "L" if pen == "M" else "l"
        current = (x, y)
        points.append((x + offset[0], y + offset[1]))
    if len(points) >= 2:
        yield points


def trace_outline(image):
    import vtracer

    image.thumbnail((1100, 1100))
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    svg = vtracer.convert_raw_image_to_svg(
        buffer.getvalue(), img_format="png",
        mode="polygon", filter_speckle=8, color_precision=5,
    )
    if len(svg) > 600_000:
        raise ValueError("Too many outline paths")
    paths = []
    for path in ElementTree.fromstring(svg).iter("{http://www.w3.org/2000/svg}path"):
        color = path.get("fill", "#15191e")
        if not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
            color = "#15191e"
        if min(int(color[i:i + 2], 16) for i in (1, 3, 5)) >= 239:
            continue
        for points in polygon_paths(path):
            if 3 <= len(points) <= MAX_PATH_POINTS:
                paths.append({"points": points, "color": color})
            if len(paths) > MAX_ELEMENTS:
                raise ValueError("Too many outline paths")
    return {"paths": paths}


class handler(BaseHTTPRequestHandler):
    def reply(self, status, value):
        body = json.dumps(value, allow_nan=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        origin = self.headers.get("Origin")
        if self.headers.get("X-Astra-Figure") != "extract" or (
            origin and origin != "https://" + self.headers.get("Host", "")
        ):
            return self.reply(403, {"error": "Astra에서 다시 시도해 주세요."})
        mode = parse_qs(urlsplit(self.path).query).get("mode", [""])[0]
        mime = self.headers.get("Content-Type")
        if mode not in ("lines", "trace") or mime not in IMAGE_FORMATS:
            return self.reply(400, {"error": "그림 형식을 확인해 주세요."})
        size = self.headers.get("Content-Length", "")
        if not re.fullmatch(r"[0-9]{1,8}", size) or not 1 <= int(size) <= MAX_BYTES:
            return self.reply(413, {"error": "원본 구역을 조금 줄여서 다시 시도해 주세요."})
        status = account_status(self.headers)
        if status != 200:
            return self.reply(status, {"error": {
                401: "로그인한 뒤 다시 시도해 주세요.",
                409: "로그인 계정이 바뀌었어요. Astra를 다시 열어 주세요.",
                503: "로그인 서비스에 연결할 수 없어요.",
            }[status]})
        try:
            image = prepare_image(self.rfile.read(int(size)), mime)
            result = extract_lines(image) if mode == "lines" else trace_outline(image)
        except (ValueError, UnidentifiedImageError, Image.DecompressionBombError, OSError):
            return self.reply(422, {"error": "그림을 읽기 어려워요. 범위를 줄이거나 이미지로 넣어 보세요."})
        except Exception as error:
            print("Astra figure extraction:", type(error).__name__, file=sys.stderr)
            return self.reply(503, {"error": "그림 변환을 완료할 수 없어요. 잠시 후 다시 시도해 주세요."})
        return self.reply(200, result)
