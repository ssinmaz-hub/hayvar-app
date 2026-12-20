"""Tüm dış istekler için ortak istemci: zaman aşımı, tekrar deneme ve nazik bekleme."""
import time

import httpx

from ..config import REQUEST_PAUSE

_last_call: dict[str, float] = {}


class FetchError(RuntimeError):
    pass


def get(url: str, *, headers: dict | None = None, params: dict | None = None,
        retries: int = 3, timeout: float = 30.0) -> httpx.Response:
    host = httpx.URL(url).host
    for attempt in range(retries + 1):
        wait = REQUEST_PAUSE - (time.monotonic() - _last_call.get(host, 0))
        if wait > 0:
            time.sleep(wait)
        _last_call[host] = time.monotonic()
        try:
            r = httpx.get(url, headers=headers, params=params, timeout=timeout, follow_redirects=True)
        except httpx.HTTPError as e:
            if attempt == retries:
                raise FetchError(f"{url}: {e}") from e
            time.sleep(2 ** attempt)
            continue
        if r.status_code in (429, 500, 502, 503, 504) and attempt < retries:
            time.sleep(2 ** (attempt + 1))
            continue
        if r.status_code >= 400:
            raise FetchError(f"{url}: HTTP {r.status_code}")
        return r
    raise FetchError(url)
