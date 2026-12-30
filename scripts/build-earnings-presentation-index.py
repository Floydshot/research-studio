"""Index the slides referenced by the Research reports without hosting the documents.

Regenerate with Python 3.10+, pypdfium2, Node.js and tesseract.js.
Set TREEHOUSE_TESSDATA to use a local directory containing eng.traineddata.
"""

import io
import json
import posixpath
import re
import subprocess
import tempfile
import unicodedata
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Lock

CLIENT = Path(__file__).resolve().parents[1] / "client"
CATALOGUES = ("msft-calls", "amazon", "meta")
DOCUMENT_HOSTS = {
    "cdn-dynmedia-1.microsoft.com",
    "download.microsoft.com",
    "c.s-microsoft.com",
    "s2.q4cdn.com",
    "s21.q4cdn.com",
}
PRESENTATION_NS = "http://schemas.openxmlformats.org/presentationml/2006/main"
OFFICE_REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PACKAGE_REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships"
DRAWING_NS = "http://schemas.openxmlformats.org/drawingml/2006/main"
MAX_BYTES = 16 * 1024 * 1024
PDF_LOCK = Lock()


def document_url(address):
    viewer = urllib.parse.urlsplit(address)
    if viewer.hostname == "view.officeapps.live.com":
        address = urllib.parse.parse_qs(viewer.query)["src"][0]
    source = urllib.parse.urlsplit(address)
    if source.scheme != "https" or source.hostname not in DOCUMENT_HOSTS:
        raise ValueError(f"Unknown presentation source {source.hostname}")
    return address


def resolve_target(base, target):
    return target.lstrip("/") if target.startswith("/") else posixpath.normpath(f"{base}/{target}")


def slide_images(archive, path):
    relationship_path = posixpath.join(posixpath.dirname(path), "_rels", posixpath.basename(path) + ".rels")
    if relationship_path not in archive.namelist():
        return []
    relationships = ET.fromstring(archive.read(relationship_path))
    return [
        resolve_target(posixpath.dirname(path), row.attrib["Target"])
        for row in relationships.iter(f"{{{PACKAGE_REL_NS}}}Relationship")
        if row.attrib["Type"].endswith("/image") and row.attrib.get("TargetMode") != "External"
    ]


def powerpoint_slides(payload, ocr):
    with zipfile.ZipFile(io.BytesIO(payload)) as archive, tempfile.TemporaryDirectory() as working:
        presentation = ET.fromstring(archive.read("ppt/presentation.xml"))
        relationships = ET.fromstring(archive.read("ppt/_rels/presentation.xml.rels"))
        targets = {
            row.attrib["Id"]: row.attrib["Target"]
            for row in relationships.iter(f"{{{PACKAGE_REL_NS}}}Relationship")
        }
        slides, image_paths, image_pages = [], [], []
        for item in presentation.iter(f"{{{PRESENTATION_NS}}}sldId"):
            target = targets[item.attrib[f"{{{OFFICE_REL_NS}}}id"]]
            path = resolve_target("ppt", target)
            slide = ET.fromstring(archive.read(path))
            text = " ".join(
                "".join(run.text or "" for run in paragraph.iter(f"{{{DRAWING_NS}}}t"))
                for paragraph in slide.iter(f"{{{DRAWING_NS}}}p")
            ).strip()
            slides.append(text)
            for image in slide_images(archive, path):
                extension = Path(image).suffix.lower()
                if extension not in {".jpg", ".jpeg", ".png", ".tif", ".tiff"}:
                    continue
                extract = Path(working) / (str(len(image_paths)) + extension)
                extract.write_bytes(archive.read(image))
                image_paths.append(extract)
                image_pages.append(len(slides) - 1)
        if image_paths:
            result = subprocess.run(['node', ocr, *image_paths], capture_output=True, check=True, timeout=180)
            for page, words in zip(image_pages, json.loads(result.stdout), strict=True):
                slides[page] += " " + " ".join(words)
        return slides


def pdf_slides(payload):
    import pypdfium2

    with PDF_LOCK, pypdfium2.PdfDocument(payload) as document:
        for page in document:
            text = page.get_textpage()
            try:
                yield text.get_text_bounded()
            finally:
                text.close()
                page.close()


def index_document(address, ocr):
    request = urllib.request.Request(address, headers={"User-Agent": "Treehouse Research presentation index"})
    with urllib.request.urlopen(request, timeout=25) as response:
        document_url(response.geturl())
        payload = response.read(MAX_BYTES + 1)
    if len(payload) > MAX_BYTES:
        raise ValueError(f"Presentation larger than {MAX_BYTES} bytes")
    slides = powerpoint_slides(payload, ocr) if zipfile.is_zipfile(io.BytesIO(payload)) else list(pdf_slides(payload))
    words = {}
    for number, slide in enumerate(slides, start=1):
        normalized = unicodedata.normalize("NFKC", slide).lower()
        for term in set(re.findall(r"[^\W_]+", normalized)):
            words.setdefault(term, []).append(number)
    if not slides or not words:
        raise ValueError(f"No slide text at {address}")
    return address, {"pages": len(slides), "terms": words}


def main():
    addresses = set()
    for name in CATALOGUES:
        report = json.loads((CLIENT / f"deep-research-{name}.json").read_text())
        addresses.update(document_url(row["presentationUrl"]) for row in report["quarters"] if row.get("presentationUrl"))
    ocr = Path(__file__).with_name("earnings-presentation-ocr.cjs")
    with ThreadPoolExecutor(max_workers=4) as pool:
        index = dict(pool.map(lambda address: index_document(address, ocr), sorted(addresses)))
    output = CLIENT / "deep-research-presentation-index.json"
    output.write_text(json.dumps(index, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n")
    print(f"Indexed {sum(row['pages'] for row in index.values())} slides in {len(index)} presentations.")


if __name__ == "__main__":
    main()
