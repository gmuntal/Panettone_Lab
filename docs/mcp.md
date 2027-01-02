# Pont MCP de Panettone Lab

## Arquitectura i frontera de seguretat

```text
ChatGPT (compte amb MCP personalitzat i túnel admès)
    -> Secure MCP Tunnel sortint, configurat fora d'aquest repositori
    -> 127.0.0.1:8765/mcp (token d'entrada MCP)
    -> contenidor opcional mcp-bridge (Streamable HTTP, sense SQLite)
    -> xarxa Docker privada + Bearer token amb abast
    -> Panettone Lab /api/v1 (Flask; SQLite/photo store resten privats)
```

El contenidor de l'app no obre un endpoint MCP per si sol. El perfil `mcp` és optatiu; el port del pont queda publicat exclusivament a loopback. El túnel no forma part del codi ni s'ha creat o configurat aquí. Cal comprovar que el compte i l'entorn ChatGPT mostren l'opció Secure MCP Tunnel i poden connectar-se al servei loopback abans de desplegar. El pont implementa el Streamable HTTP sense estat del SDK MCP 2.x i limita el cos de cada petició a 1 MiB.

## Eines MCP

| Grup | Eines | Efecte |
|---|---|---|
| Consulta | `get_status`, `list_fermentations`, `get_fermentation`, `list_readings`, `list_probe_readings`, `list_photos`, `get_photo_image`, `list_events`, `export_fermentation` | Només lectura; paginació, timestamps amb zona horària, límit d'espera. L'exportació MCP es retorna en base64 fins a 8 MiB. |
| Fermentació | `add_note`, `add_manual_measurement`, `start_fermentation`, `finish_fermentation` | Token propi; el servidor rebutja la crida si `confirmed` no és `true`. Els camps reals del model v0.18.0 es conserven; no s'ha afegit tipus de fermentació a SQLite. |
| Simulació tèrmica | `get_heater_simulation_state`, `simulate_heater_command` | Token propi; llegeix el runtime existent i crida el decisor pur existent. No desa configuració ni actuacions i no importa ni crida el client RPC Shelly. |

Les consultes llegeixen les rutes `/api/v1` existents. Les escriptures noves són només tres operacions d'esdeveniment i el cicle de fermentació. Iniciar amb una fermentació activa rep un 409. Finalitzar de nou retorna el registre ja finalitzat i no duplica l'esdeveniment. No s'ha afegit taula d'idempotència; l'inici de fermentació no és idempotent entre reintents. No es pot modificar o eliminar des de MCP una dada existent. A més del camp `confirmed`, configura les confirmacions d'accions d'escriptura al client ChatGPT; el servidor rebutja `confirmed=false` o absent, però és el client qui ha de demanar aquesta aprovació a la persona.

## Credencials

Configura quatre valors aleatoris independents entre si (almenys 32 caràcters):

1. `MCP_INGRESS_TOKEN`: entrada HTTP del pont; configurar com Bearer al client/túnel.
2. `READONLY_API_TOKEN`: només consultes.
3. `FERMENTATION_WRITE_API_TOKEN`: notes, mesures, inici/final.
4. `THERMAL_SIMULATION_API_TOKEN`: estat i simulació.

Cap eina MCP rep les credencials de l'usuari web. La resposta d'error de l'adaptador no inclou cap token. Els valors només van a variables d'entorn/secret store, no al repositori ni als logs.

## Control tèrmic

`simulate_heater_command` utilitza `decide_simulated_output` amb configuració candidata en memòria i el darrer runtime guardat. El simulador conserva els interbloqueigs existents: sensor vàlid/recent, sobretemperatura, bloqueig, programa horari, màxim temps ON, temps mínim entre commutacions i modes existents. Una sortida hipotètica ON sense `confirmed=true` es rebutja. Una ordre OFF no necessita confirmació.

La resposta exposa `simulation_only=true` i `real_output_sent=false`. No es considera verificada cap protecció física: l'API la marca explícitament com a pendent/no comprovada. Aquesta feina no canvia `SHELLY_REAL_CONTROL_ENABLED`, no envia RPC al Shelly i no és un pas d'activació real.

Abans de considerar el control real cal inspecció competent del cablejat i de l'etapa de potència, verificació d'un tall tèrmic físic independent, comportament del Shelly sense comunicació i després de reiniciar, watchdog local i proves sense càrrega. Després caldria una autorització separada i una prova supervisada. No s'ha verificat cap d'aquests requisits aquí.

## Validació local

```sh
python -m unittest discover -s tests -v
node --test tests/*.test.js
```

Els tests d'API cobreixen la separació de tokens, confirmacions, validació, finalització sense duplicats i que la simulació no crida el Shelly ni desa configuració. `tests/test_mcp_security.py` comprova l'entrada Bearer del pont. El test complet requereix Python 3.12 i dependències de `requirements.txt`.

## Activació i desplegament

La configuració Compose només és una plantilla local. No s'ha desplegat. Després de configurar secrets i revisar el túnel, el pont optatiu es pot aixecar amb:

```sh
docker compose --profile mcp up -d mcp-bridge
```

No executis això a producció fins a validar la política del túnel i les credencials. L'app i els workers de captura continuen sent el servei propietari de dades i dispositius.
