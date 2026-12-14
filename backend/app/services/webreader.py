"""Read the public text of a business's website for the chatbot's knowledge.

URLs come from users, so every request (including each redirect) is checked: http(s) on standard
ports only, and the host must resolve to public addresses only. We connect to the exact address we
checked, so DNS can't be switched between the check and the request.
"""
import ipaddress
import re
import socket
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from html.parser import HTMLParser
from urllib.parse import urldefrag, urljoin, urlsplit

import httpx

MAX_BYTES = 1_500_000
MAX_REDIRECTS = 4
SKIP_EXT = re.compile(r"\.(jpe?g|png|gif|webp|svg|ico|css|js|json|pdf|zip|mp4|mp3|woff2?|ttf|xml|rss)$", re.I)
SKIP_PATH = re.compile(r"/(cart|checkout|login|signin|signup|register|account|wp-admin|wp-json|cdn-cgi)(/|$)", re.I)
# With a page limit, read the pages customers ask about first
USEFUL = re.compile(r"about|contact|faq|help|support|pric|rate|plan|menu|service|product|shop|store|collection|"
                    r"deliver|shipping|return|refund|policy|timing|location|book", re.I)
UA = "Mozilla/5.0 (compatible; BusinessSiteReader/1.0)"


class ReadError(ValueError):
    """The message is safe to show to the business owner."""


@dataclass
class Page:
    url: str
    title: str
    text: str


def _public_ip(host: str, port: int) -> str:
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except (OSError, UnicodeError) as e:
        raise ReadError(f"Could not find the website {host}") from e
    ips = [i[4][0] for i in infos]
    if not ips or any(not ipaddress.ip_address(ip.split("%")[0]).is_global for ip in ips):
        raise ReadError("This address is not a public website")
    return next((ip for ip in ips if ":" not in ip), ips[0])


def _request(url: str, timeout: float) -> tuple[int, dict, bytes]:
    try:
        u = urlsplit(url)
        port = u.port or (443 if u.scheme == "https" else 80)
        host = (u.hostname or "").encode("idna").decode()
    except (ValueError, UnicodeError) as e:
        raise ReadError("Invalid website address") from e
    if u.scheme not in ("http", "https") or not host or u.username or u.password:
        raise ReadError("Enter a website address like https://example.com")
    if port not in (80, 443):
        raise ReadError("Only standard website ports are allowed")
    ip = _public_ip(host, port)
    target = f"{u.scheme}://{f'[{ip}]' if ':' in ip else ip}:{port}{u.path or '/'}" + (f"?{u.query}" if u.query else "")
    headers = {"Host": host, "User-Agent": UA, "Accept": "text/html,application/xhtml+xml,text/plain,application/xml"}
    with httpx.Client(timeout=timeout, follow_redirects=False, trust_env=False) as c, \
            c.stream("GET", target, headers=headers, extensions={"sni_hostname": host}) as r:
        body, started = b"", time.monotonic()
        for part in r.iter_bytes():
            body += part
            if len(body) > MAX_BYTES or time.monotonic() - started > timeout * 2:
                break
        return r.status_code, dict(r.headers), body


def fetch(url: str, timeout: float = 8.0) -> tuple[str, str, str]:
    """Return (final url, content type, text)."""
    for _ in range(MAX_REDIRECTS + 1):
        try:
            status, headers, body = _request(url, timeout)
        except (httpx.HTTPError, httpx.InvalidURL) as e:
            raise ReadError(f"Could not open {urlsplit(url).hostname}") from e
        if status in (301, 302, 303, 307, 308) and headers.get("location"):
            url = urljoin(url, headers["location"])
            continue
        if status >= 400:
            raise ReadError(f"The website answered with error {status}")
        ctype = headers.get("content-type", "")
        m = re.search(r"charset=([\w-]+)", ctype)
        try:
            text = body.decode(m.group(1) if m else "utf-8", errors="replace")
        except LookupError:
            text = body.decode("utf-8", errors="replace")
        return url, ctype.split(";")[0].strip().lower(), text.replace("\x00", "")
    raise ReadError("The website redirects too many times")


class _Extract(HTMLParser):
    SKIP = {"script", "style", "noscript", "svg", "template", "iframe"}
    BLOCK = {"p", "div", "li", "br", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "section", "article", "td", "th",
             "header", "footer", "dt", "dd", "option"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.out: list[str] = []
        self.links: list[str] = []
        self.title = ""
        self.description = ""
        self._skip = 0
        self._in_title = False

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag in self.SKIP:
            self._skip += 1
        elif tag == "title" and not self._skip:
            self._in_title = True
        elif tag == "a" and a.get("href"):
            self.links.append(a["href"])
        elif tag == "meta" and (a.get("name") or "").lower() == "description":
            self.description = (a.get("content") or "").strip()
        if tag in self.BLOCK:
            self.out.append("\n")

    def handle_endtag(self, tag):
        if tag in self.SKIP:
            self._skip = max(0, self._skip - 1)
        elif tag == "title":
            self._in_title = False
        if tag in self.BLOCK:
            self.out.append("\n")

    def handle_data(self, data):
        if self._in_title:
            self.title += data
        elif not self._skip:
            self.out.append(data)


def parse_html(html: str) -> tuple[str, str, list[str]]:
    """Return (title, visible text, links)."""
    p = _Extract()
    p.feed(html)
    lines = [re.sub(r"\s+", " ", ln).strip() for ln in re.split(r"\n", "".join(p.out))]
    if p.description:
        lines.insert(0, p.description)
    return re.sub(r"\s+", " ", p.title).strip(), "\n".join(ln for ln in lines if ln), p.links


def _site(url: str) -> str:
    return (urlsplit(url).hostname or "").removeprefix("www.")


def read_site(url: str, max_pages: int = 20, budget_seconds: float = 25.0) -> list[Page]:
    """Read the given page and the pages it links to on the same site."""
    if "://" not in url:
        url = "https://" + url
    deadline = time.monotonic() + budget_seconds
    home_url, ctype, html = fetch(url)
    if ctype and "html" not in ctype and ctype != "text/plain":
        raise ReadError("This link is not a web page")
    site = _site(home_url)
    title, text, links = parse_html(html)
    pages = [Page(home_url, title, text)]
    seen = {urldefrag(home_url)[0].rstrip("/")}

    def collect(base: str, hrefs: list[str]) -> list[str]:
        out = []
        for h in hrefs:
            try:
                full = urldefrag(urljoin(base, h))[0]
                parts = urlsplit(full)
                same = parts.scheme in ("http", "https") and _site(full) == site
            except ValueError:
                continue
            key = full.rstrip("/")
            if same and key not in seen and not SKIP_EXT.search(parts.path) and not SKIP_PATH.search(parts.path):
                seen.add(key)
                out.append(full)
        return out

    queue = collect(home_url, links)
    try:
        _, _, xml = fetch(urljoin(home_url, "/sitemap.xml"), timeout=5)
        queue += collect(home_url, re.findall(r"<loc>\s*([^<\s]+)\s*</loc>", xml)[:200])
    except ReadError:
        pass

    def read(u: str):
        try:
            final, ct, body = fetch(u, timeout=6)
            if _site(final) != site or (ct and "html" not in ct):
                return None
            return final, *parse_html(body)
        except ReadError:
            return None

    with ThreadPoolExecutor(5) as pool:
        while queue and len(pages) < max_pages and time.monotonic() < deadline:
            queue.sort(key=lambda u: not USEFUL.search(urlsplit(u).path))  # stable: keeps site order otherwise
            batch, queue = queue[:5], queue[5:]
            for res in pool.map(read, batch):
                if res and len(pages) < max_pages:
                    final, t, body, more = res
                    pages.append(Page(final, t, body))
                    queue += collect(final, more)
    return pages
