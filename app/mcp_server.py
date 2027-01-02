"""MCP adapter for Panettone Lab's scoped HTTP API.

This process never opens SQLite or talks to the camera/Shelly. It is intended
to run behind the optional compose profile and be reached only on loopback by
an operator-managed Secure MCP Tunnel.
"""

from __future__ import annotations

import base64
import os
from typing import Any

import requests
from mcp.server.mcpserver import Image, MCPServer
import uvicorn

from .mcp_security import BearerTokenASGI


API_BASE_URL = os.getenv("MCP_API_BASE_URL", "http://panettone-lab:8080").rstrip("/")
READ_TOKEN = os.getenv("MCP_READ_TOKEN", "")
WRITE_TOKEN = os.getenv("MCP_WRITE_TOKEN", "")
CONTROL_TOKEN = os.getenv("MCP_CONTROL_TOKEN", "")
INGRESS_TOKEN = os.getenv("MCP_INGRESS_TOKEN", "")
TIMEOUT_SECONDS = 10
MAX_EXPORT_BYTES = 8 * 1024 * 1024
_configured_tokens = (READ_TOKEN, WRITE_TOKEN, CONTROL_TOKEN, INGRESS_TOKEN)
if any(not token or len(token) < 32 for token in _configured_tokens):
    raise RuntimeError("Els quatre tokens MCP/API han d'estar configurats i tenir 32 caràcters o més")
if len(set(_configured_tokens)) != len(_configured_tokens):
    raise RuntimeError("Els quatre tokens MCP/API han de ser diferents")


class ApiClient:
    def __init__(self, base_url: str, token: str):
        if not token or len(token) < 32:
            raise RuntimeError("Cal configurar un token MCP independent de 32 caràcters o més")
        self.base_url = base_url.rstrip("/")
        self.token = token

    def request(self, method: str, path: str, *, params=None, payload=None):
        response = requests.request(
            method, self.base_url + path, params=params, json=payload,
            headers={"Authorization": f"Bearer {self.token}"},
            timeout=(3, TIMEOUT_SECONDS),
        )
        if response.status_code >= 400:
            # Do not include request headers or credential values in tool errors.
            try:
                message = response.json().get("error", "La petició ha fallat")
            except (ValueError, AttributeError):
                message = "La petició ha fallat"
            raise ValueError(f"API Panettone Lab ({response.status_code}): {message}")
        return response

    def bytes(self, method: str, path: str, max_bytes: int) -> bytes:
        with requests.Session() as session:
            response = session.request(
                method, self.base_url + path,
                headers={"Authorization": f"Bearer {self.token}"},
                timeout=(3, TIMEOUT_SECONDS), stream=True,
            )
            if response.status_code >= 400:
                try:
                    message = response.json().get("error", "La petició ha fallat")
                except (ValueError, AttributeError):
                    message = "La petició ha fallat"
                raise ValueError(f"API Panettone Lab ({response.status_code}): {message}")
            content_length = response.headers.get("Content-Length")
            if content_length and int(content_length) > max_bytes:
                raise ValueError(f"La resposta supera el límit de {max_bytes} bytes")
            chunks, total = [], 0
            for chunk in response.iter_content(chunk_size=64 * 1024):
                total += len(chunk)
                if total > max_bytes:
                    raise ValueError(f"La resposta supera el límit de {max_bytes} bytes")
                chunks.append(chunk)
            return b"".join(chunks)

    def json(self, method: str, path: str, **kwargs):
        return self.request(method, path, **kwargs).json()


read_api = ApiClient(API_BASE_URL, READ_TOKEN)
write_api = ApiClient(API_BASE_URL, WRITE_TOKEN)
control_api = ApiClient(API_BASE_URL, CONTROL_TOKEN)
mcp = MCPServer("Panettone Lab")


@mcp.tool()
def get_status() -> dict[str, Any]:
    """Consulta l'estat del registre, sensors i versió de Panettone Lab."""
    return read_api.json("GET", "/api/v1/status")


@mcp.tool()
def list_fermentations(start: str | None = None, end: str | None = None,
                       limit: int = 100, offset: int = 0) -> dict[str, Any]:
    """Llista fermentacions. start/end són ISO 8601 amb zona horària."""
    return read_api.json("GET", "/api/v1/fermentations",
                         params=_page_params(start, end, limit, offset))


@mcp.tool()
def get_fermentation(fermentation_id: int) -> dict[str, Any]:
    """Consulta el resum, esdeveniments i recomptes d'una fermentació."""
    return read_api.json("GET", f"/api/v1/fermentations/{_positive_id(fermentation_id)}")


@mcp.tool()
def list_readings(fermentation_id: int | None = None, start: str | None = None,
                  end: str | None = None, limit: int = 200,
                  offset: int = 0) -> dict[str, Any]:
    """Consulta lectures ambientals paginades; no agrega ni altera dades."""
    params = _page_params(start, end, limit, offset)
    if fermentation_id is not None:
        params["fermentation_id"] = _positive_id(fermentation_id)
    return read_api.json("GET", "/api/v1/readings", params=params)


@mcp.tool()
def list_probe_readings(fermentation_id: int | None = None, start: str | None = None,
                        end: str | None = None, limit: int = 200,
                        offset: int = 0) -> dict[str, Any]:
    """Consulta lectures de la sonda de massa, si n'hi ha."""
    params = _page_params(start, end, limit, offset)
    if fermentation_id is not None:
        params["fermentation_id"] = _positive_id(fermentation_id)
    return read_api.json("GET", "/api/v1/probe/readings", params=params)


@mcp.tool()
def list_photos(fermentation_id: int | None = None, start: str | None = None,
                end: str | None = None, limit: int = 100,
                offset: int = 0) -> dict[str, Any]:
    """Consulta metadades cronològiques de fotografies."""
    params = _page_params(start, end, limit, offset)
    if fermentation_id is not None:
        params["fermentation_id"] = _positive_id(fermentation_id)
    return read_api.json("GET", "/api/v1/photos", params=params)


@mcp.tool()
def get_photo_image(photo_id: int) -> Image:
    """Retorna la fotografia original JPEG com a contingut d'imatge MCP."""
    content = read_api.bytes("GET", f"/api/v1/photos/{_positive_id(photo_id)}/image", 12 * 1024 * 1024)
    return Image(data=content, format="jpeg")


@mcp.tool()
def list_events(fermentation_id: int | None = None, start: str | None = None,
                end: str | None = None, limit: int = 200,
                offset: int = 0) -> dict[str, Any]:
    """Consulta esdeveniments registrats, sense inferir-ne de nous."""
    params = _page_params(start, end, limit, offset)
    if fermentation_id is not None:
        params["fermentation_id"] = _positive_id(fermentation_id)
    return read_api.json("GET", "/api/v1/events", params=params)


@mcp.tool()
def export_fermentation(fermentation_id: int) -> dict[str, Any]:
    """Descarrega un ZIP exportat; el retorna en base64 si és inferior a 8 MiB."""
    content = read_api.bytes("GET", f"/api/v1/fermentations/{_positive_id(fermentation_id)}/export",
                             MAX_EXPORT_BYTES)
    return {"filename": f"panettone_lab_fermentacio_{fermentation_id}.zip",
            "content_type": "application/zip", "size_bytes": len(content),
            "base64": base64.b64encode(content).decode("ascii")}


@mcp.tool()
def add_note(fermentation_id: int, note: str, confirmed: bool) -> dict[str, Any]:
    """Afegeix una nota; confirmed ha de ser true després de confirmar-ho."""
    return write_api.json("POST", f"/api/v1/fermentations/{_positive_id(fermentation_id)}/events",
                          payload={"event_type": "manual_note", "details": note,
                                   "confirmed": confirmed})


@mcp.tool()
def add_manual_measurement(fermentation_id: int, measurement: str, value: float,
                           confirmed: bool) -> dict[str, Any]:
    """Afegeix pH o temperatura de massa a l'historial existent."""
    if measurement == "ph":
        payload = {"event_type": "ph_measurement", "ph": value}
    elif measurement == "dough_temperature_c":
        payload = {"event_type": "dough_temperature", "dough_temp_c": value}
    else:
        raise ValueError("measurement ha de ser ph o dough_temperature_c")
    payload["confirmed"] = confirmed
    return write_api.json("POST", f"/api/v1/fermentations/{_positive_id(fermentation_id)}/events",
                          payload=payload)


@mcp.tool()
def start_fermentation(fields: dict[str, Any], confirmed: bool) -> dict[str, Any]:
    """Inicia una fermentació després de confirmació explícita."""
    if not isinstance(fields, dict):
        raise ValueError("fields ha de ser un objecte")
    payload = dict(fields)
    payload["confirmed"] = confirmed
    return write_api.json("POST", "/api/v1/fermentations", payload=payload)


@mcp.tool()
def finish_fermentation(fermentation_id: int, confirmed: bool) -> dict[str, Any]:
    """Finalitza una fermentació després de confirmació explícita."""
    return write_api.json("POST", f"/api/v1/fermentations/{_positive_id(fermentation_id)}/end",
                          payload={"confirmed": confirmed})


@mcp.tool()
def get_heater_simulation_state() -> dict[str, Any]:
    """Consulta l'estat del controlador; no llegeix directament el Shelly."""
    return control_api.json("GET", "/api/v1/control/simulation")


@mcp.tool()
def simulate_heater_command(command: dict[str, Any]) -> dict[str, Any]:
    """Avalua una ordre hipotètica; no la desa ni l'envia a cap dispositiu."""
    if not isinstance(command, dict):
        raise ValueError("command ha de ser un objecte")
    return control_api.json("POST", "/api/v1/control/simulation", payload=command)


def _positive_id(value: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < 1:
        raise ValueError("L'identificador ha de ser un enter positiu")
    return value


def _page_params(start, end, limit, offset):
    if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= 1000:
        raise ValueError("limit ha de ser 1..1000")
    if isinstance(offset, bool) or not isinstance(offset, int) or offset < 0:
        raise ValueError("offset ha de ser >= 0")
    params = {"limit": limit, "offset": offset}
    if start is not None:
        params["start"] = start
    if end is not None:
        params["end"] = end
    return params


if __name__ == "__main__":
    app = BearerTokenASGI(mcp.streamable_http_app(
        host="0.0.0.0", stateless_http=True, json_response=True,
        max_request_body_size=1024 * 1024,
    ), INGRESS_TOKEN)
    uvicorn.run(app, host="0.0.0.0", port=8000, access_log=False)
