import socket

import pytest

from app.services import webreader
from app.services.webreader import ReadError, fetch, parse_html, read_site


@pytest.mark.parametrize("url", [
    "http://127.0.0.1/", "http://localhost/", "http://10.0.0.5/", "http://192.168.1.1/", "http://169.254.169.254/latest",
    "http://[::1]/", "http://[::ffff:127.0.0.1]/", "http://0.0.0.0/", "http://2130706433/", "file:///etc/passwd",
    "ftp://example.com/", "http://example.com:8000/", "http://user:pw@example.com/", "http://", "http://100.64.0.1/",
])
def test_private_and_odd_addresses_blocked(url, monkeypatch):
    def no_network(*a, **k):
        raise AssertionError("must not connect")
    monkeypatch.setattr(webreader.httpx, "Client", no_network)
    with pytest.raises(ReadError):
        fetch(url)


def test_host_with_any_private_ip_blocked(monkeypatch):
    monkeypatch.setattr(socket, "getaddrinfo", lambda *a, **k: [
        (2, 1, 6, "", ("93.184.216.34", 80)), (2, 1, 6, "", ("10.0.0.1", 80))])
    with pytest.raises(ReadError):
        fetch("http://rebind.example.com/")


def test_redirect_to_private_blocked(monkeypatch):
    real = webreader._request

    def req(url, timeout):
        if "public" in url:
            return 302, {"location": "http://169.254.169.254/"}, b""
        return real(url, timeout)
    monkeypatch.setattr(webreader, "_request", req)
    with pytest.raises(ReadError, match="public website"):
        fetch("http://public.example.com/")


def test_parse_html():
    title, text, links = parse_html(
        "<html><head><title> My  Shop </title><meta name=description content='Best shirts'><style>x{}</style></head>"
        "<body><script>var a=1</script><h1>Shirts</h1><p>Rs&nbsp;500 <b>only</b></p><a href='/b'>B</a></body>")
    assert title == "My Shop" and links == ["/b"]
    assert text.split("\n") == ["Best shirts", "Shirts", "Rs 500 only", "B"]


def test_read_site_stays_on_site(monkeypatch):
    site = {
        "https://shop.com/": "<a href='/a'>a</a><a href='https://other.com/x'>o</a><a href='/cart'>c</a><a href='/i.jpg'>i</a>",
        "https://shop.com/sitemap.xml": "<loc>https://www.shop.com/c</loc>",
        "https://shop.com/a": "<a href='/'>home</a><a href='/a#top'>t</a>AAA",
        "https://www.shop.com/c": "CCC",
    }
    asked = []

    def fake(url, timeout=8):
        asked.append(url)
        if url not in site:
            raise ReadError("404")
        return url, "text/html", site[url]
    monkeypatch.setattr(webreader, "fetch", fake)
    pages = read_site("shop.com".replace("shop.com", "https://shop.com/"))
    assert {p.url for p in pages} == {"https://shop.com/", "https://shop.com/a", "https://www.shop.com/c"}
    assert len(asked) == len(set(asked)) and not any("other.com" in u or "cart" in u for u in asked)
