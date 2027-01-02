# Panettone Lab v0.19.0

v0.19.0 afegeix un pont MCP opcional per consultar dades, anotar/iniciar/finalitzar fermentacions i simular ordres tèrmiques. El pont només usa l'API interna autenticada, requereix credencials separades i es publica a loopback. També evita el zoom automàtic de Safari a iOS en enfocar els camps d'inici de sessió i manté el zoom manual. No s'ha desplegat ni s'ha activat control real de la manta. [Detall i límits MCP](docs/mcp.md).

v0.18.0 incorpora fites d’alçada, una previsió orientativa de duplicació i triplicació i intervals per revisar les últimes hores de cada fermentació. Separa la temperatura actual de la sonda de les lectures històriques. [Notes v0.18.0](docs/v0.18.0.md).

v0.17.8 fa que finalitzar una fermentació sigui immediat i independent de la càrrega de l’historial. El refresc habitual només consulta les dades resum; fotografies, esdeveniments i espai ocupat es carreguen quan s’obre l’historial. La notificació de finalització ja no bloqueja la confirmació. No modifica les dades existents ni el control tèrmic. [Notes v0.17.8](docs/v0.17.8.md).

v0.17.7 posa la creu de tancament petita a dalt a la dreta de la foto ampliada, manté els botons per canviar de foto a baix a la dreta amb el mateix estil que la vista normal, deixa només el dia i l’hora a la llegenda de la gràfica i simplifica el peu de pàgina. No modifica API, dades, SQLite ni control tèrmic. [Notes v0.17.7](docs/v0.17.7.md).

v0.17.6 posa noms complets als controls de gràfica i inicials als valors seleccionats, limita la pantalla completa a l’acció d’ampliació i hi afegeix navegació i cronologia de fotos. També compacta les targetes i la barra inferior i evita el zoom per pinça. No modifica API, SQLite, dades ni control tèrmic. [Notes v0.17.6](docs/v0.17.6.md).

v0.17.4 compacta la graella principal en quatre quadres, mostra la data i antiguitat de la foto sobre la imatge, i redueix l’espai de la secció «Evolució» i dels controls d’acció. No modifica API, SQLite, dades ni control tèrmic. [Notes v0.17.4](docs/v0.17.4.md).

v0.17.3 compacta les dades principals de la vista simple, agrupa temperatura i humitat, simplifica el selector i la llegenda de l’evolució, deixa els valors seleccionats visibles sota el gràfic i redueix el menú mòbil a icones coherents. No modifica API, SQLite, dades ni control tèrmic. [Notes v0.17.3](docs/v0.17.3.md).

v0.17.2 corregeix el límit temporal de les gràfiques de fermentacions actives: les lectures vàlides ja no es descarten per un valor final de sessió absent. No modifica API, SQLite, dades, captura ni control tèrmic. [Notes v0.17.2](docs/v0.17.2.md).

v0.17.2 corregeix el límit temporal de les gràfiques de fermentacions actives: les lectures vàlides ja no es descarten per un valor final de sessió absent. No modifica API, SQLite, dades, captura ni control tèrmic. [Notes v0.17.2](docs/v0.17.2.md).

v0.17.1 corregeix la càrrega de dades en canviar la fermentació seleccionada, elimina textos i accions redundants de la cronologia de fotos, afegeix una línia de cursor al gràfic i alinea la correcció manual de superfície amb la posició desada. No modifica APIs, SQLite, dades, càlibratge emmagatzemat ni control tèrmic. [Notes v0.17.1](docs/v0.17.1.md).

v0.17.0 uneix en una sola gràfica la temperatura de cambra, la temperatura de massa, la humitat i el creixement visual fiable; afegeix selecció explícita de fermentació, cronologia temporal de fotos, sincronització foto/gràfic i refresc en reobrir la PWA. Les consultes de gràfic només llegeixen dades de la sessió seleccionada. No modifica SQLite, dades, calibratges ni control tèrmic. [Notes v0.17.0](docs/v0.17.0.md).

v0.16.1 corregeix el canvi entre mode simple i avançat, recupera la versió i «by gmuntal» a la capçalera, compacta la navegació inferior i centralitza el versionat de la memòria cau PWA. No modifica APIs, SQLite, dades, captura ni control tèrmic. [Notes v0.16.1](docs/v0.16.1.md).

v0.16.0 compacta la vista simple, fa protagonista la fotografia sense deformar-la, permet recórrer captures, obrir-les a pantalla completa i entrar a «Ajustar detecció». La gràfica combina cambra, massa i humitat amb llegenda interactiva i consulta de valors. En iniciar des del mode simple, activa el seguiment automàtic si encara estava aturat; no altera la lògica de sensors, sessions, calibratge, dades ni control tèrmic. [Notes v0.16.0](docs/v0.16.0.md).

v0.15.0 introdueix el mode simple amb inici guiat en tres passos, seguiment essencial, finalització clara i navegació «Inici / Històric / Ajustos». El mode avançat conserva les pantalles i eines existents. No modifica API, esquema SQLite, dades ni control tèrmic. [Notes v0.15.0](docs/v0.15.0.md).

v0.14.0 afegeix una base de temes clar/fosc/automàtic, amb preferència local persistent i coherència de colors a l’accés i al dashboard. No canvia el flux de fermentació, el registre, les API, SQLite ni el control tèrmic. [Notes v0.14.0](docs/v0.14.0.md).

v0.13.0 replanteja la navegació per a nous usuaris: quatre seccions principals, «Eines» agrupa fotografies i ajustos, i el resum separa explícitament el registre automàtic de les sessions de fermentació. Si no hi ha cap fermentació activa, ofereix començar-ne una directament des del resum. No modifica la recollida de dades, l’autenticació, SQLite ni el control tèrmic. [Notes v0.13.0](docs/v0.13.0.md).

v0.12.2 simplifica la pantalla d’inici: agrupa les lectures en una graella compacta també al mòbil i deixa la gràfica i la captura recent dins «Historial i fotografies», plegat inicialment. Les seccions i funcions continuen disponibles. No canvia APIs, autenticació, SQLite, recollida de dades ni control tèrmic. [Notes v0.12.2](docs/v0.12.2.md).

v0.12.1 fa més visibles l’hora i la vigència de les lectures, diferencia errors i captures antigues, clarifica les escales de temperatura/humitat amb una taula accessible, i ajusta el dashboard a pantalles estretes amb controls tàctils més grans. No canvia APIs, scheduler, autenticació, esquema SQLite, recollida ni dades existents. El redisseny no afegeix ni modifica ordres de control tèrmic. [Notes v0.12.1](docs/v0.12.1.md).

v0.12.0 afegeix una sonda de massa ESP32 opcional: lectura HTTP autenticada independent del Shelly, registre SQLite separat, temperatura ambiental i de massa al mateix gràfic, activació des de Configuració i exportació CSV. [Configuració i proves](docs/v0.12.0.md).

v0.11.2 millora la revisió del creixement: permet corregir manualment la superfície amb auditoria separada, explica les deteccions automàtiques dubtoses, simplifica el calibratge, retalla les superposicions a cada fotografia i afegeix marcadors a la cronologia. La vista mòbil dona més espai a la càmera i respecta les zones segures de la pantalla. La detecció de moviment i la validació en un iPhone físic encara no s'han verificat; consulta les [notes de la versió](docs/v0.11.2.md).

v0.11.0 afegeix l'ajust auditat del període de fermentacions finalitzades, la pausa de càmera per sessió i una prova física temporitzada de manta protegida. També incorpora comparació/timelapse, monitoratge de recursos, notificacions, exportació i arxivament intel·ligent. Decisions de seguretat i límits: [guia v0.11.0](docs/v0.11.0.md).

PWA local en català per observar la fermentació del lievito madre. El servei és autònom i no depèn de Cuinetes: parla directament amb la Tapo C210 i el Shelly Plus UNI a la xarxa local.

## Arquitectura

```text
Tapo C210 --RTSP /stream1--┐
                           ├--> Panettone Lab (Flask + FFmpeg) --> SQLite + /data/photos
Shelly Plus UNI --RPC------┘                  │
                                              └--> Dashboard PWA + API autenticada
GitHub Actions --> GHCR (amd64 + arm64) --> Portainer Stack des d'aquest repositori
```

- Un contenidor i un procés Gunicorn amb un worker: els treballs periòdics s’executen una sola vegada.
- Fotografia cada 120 segons; temperatura i humitat cada 30 segons.
- El seguiment es pot iniciar i aturar des del dashboard. Aturat, no es fan lectures ni es capturen fotos; l’estat es conserva a SQLite i també després de reiniciar el contenidor. En una instal·lació nova queda aturat fins que s’inicia manualment.
- Base SQLite, fotografies i estat preparats dins d’un volum persistent. A l'actualització a v0.4.0 s'afegeixen taules i enllaços opcionals amb `ALTER TABLE` només quan falten; cap lectura/foto antiga no s'esborra ni es reescriu. Fes còpia del volum abans d'actualitzar.
- L’anàlisi visual estima l’alçada de la massa dins una zona del pot que es pot calibrar des del dashboard. Es pot marcar un nivell inicial i seguir-ne la variació al llarg del temps. És una estimació d’alçada visible, no del pes ni del volum real.
- **Càmera v0.9.0:** els ajustos locals no són sobreescrits pel refresc periòdic; el calibratge es verifica després de desar-lo, i la referència inicial s’estabilitza i es pot inicialitzar des de la primera captura posterior a l’inici de la fermentació.
- En obrir «Configura la zona del pot», es captura una imatge actual i se’n prova la detecció provisional amb la zona seleccionada; no s’afegeix a l’historial de fotografies. Es pot repetir la prova després d’ajustar el rectangle.
- Els fotogrames sense una transició prou clara es desen sense mesura. La càmera i el pot han de quedar fixos; cal revisar la zona calibrada després de moure’ls.
- Pillow redimensiona les captures abans de l’anàlisi per mantenir baix el cost de CPU a la Raspberry Pi.
- El service worker desa només l’esquelet estàtic. Dades, captures i sessió requereixen connexió i autenticació.
- **Logotip i icones v0.6.0:** màster oficial a `app/static/icons/logo-original.png`; icones PWA, Apple, favicon i versió maskable a `app/static/icons/`. Els enllaços porten versió i el service worker substitueix la memòria cau antiga en activar-se.
- **Control de fermentadora v0.8.1:** supervisió cada 5 s, modes Automàtic/Manual/Aturat, histèresi, horaris, alarmes i registre SQLite. La demanda continua en simulació per defecte.
- **Sortida real implementada però desarmada.** La manta tèrmica és `switch:0` segons confirmació de l’usuari. No s’envien ordres reals fins que l’habilitació, el cablejat, el tall tèrmic independent, l’estat segur després de reiniciar i el watchdog local s’hagin verificat i configurat. Aquests cinc permisos de seguretat continuen a `false` per defecte. `toggle_after` es renova mentre el controlador demana escalfor, però falta provar en aquest Shelly que el temporitzador local talla realment davant una pèrdua de la Raspberry. Vegeu [l’auditoria](docs/fermenter-audit.md) i [la guia v0.11.0](docs/v0.11.0.md).

## Execució local

```sh
cp .env.example .env
```

Canvia `APP_SECRET_KEY` per una clau aleatòria d’almenys 32 caràcters i configura credencials d’accés i de dispositius. Després:

```sh
docker compose up -d --build
```

Obre `http://<IP-Raspberry-Pi>:8088`. La primera arrencada crea la base de dades i inicia els cicles de captura/lectura. L’aplicació exigeix usuari, contrasenya i clau de sessió; no hi ha credencial per defecte.

En producció amb HTTPS, defineix `SESSION_COOKIE_SECURE=true`. Mantén el servei en una VLAN/LAN de confiança o posa’l darrere del proxy HTTPS que ja gestioni la xarxa; el contenidor no publica ni reutilitza cap port o volum d’un altre servei.

## Portainer i GitOps

1. Crea el repositori GitHub `panettone-lab` i puja aquesta branca `main`.
2. A GitHub, activa Actions. El workflow publica `ghcr.io/<propietari>/panettone-lab:latest` per a `main`, i tags `v*` per a versions, en `linux/amd64` i `linux/arm64`.
3. Publica la imatge del paquet GHCR per permetre a la Raspberry Pi descarregar-la; si és privada, crea un registry credential a Portainer.
4. A Portainer crea una Stack des del repositori GitHub, branca `main`, compose path `docker-compose.yml`; activa GitOps/polling segons la política d’actualització desitjada i configura «re-pull image» en redeploy perquè recarregui `latest`.
5. Afegeix a la configuració de variables d’entorn de la Stack `APP_SECRET_KEY`, `AUTH_USERNAME` i `AUTH_PASSWORD` (obligatòries); introdueix-hi també les credencials de dispositius si en fas servir. No pugis `.env` ni secrets a Git. Ajusta `GHCR_IMAGE` al camí real del paquet. Per a `docker compose` local, copia `.env.example` a `.env`.
6. Per activar les consultes externes de només lectura, crea un token llarg i aleatori i desa'l com a `READONLY_API_TOKEN` a Portainer. Si el deixes buit, l'API v1 respon amb 401. El token és independent del login web i no permet canviar el monitoratge ni controlar dispositius.
7. Portainer crea el volum `panettone_lab_data`. Abans d’actualitzar, mantén còpia de seguretat d’aquest volum; un deploy de Stack no l’esborra.

Per a un deploy reproduïble, canvia `IMAGE_TAG` a un tag semàntic (`v0.6.0`, per exemple) i fes que el commit de GitOps apunti a aquell tag. `latest` simplifica la primera instal·lació però és mutable.

Amb `latest`, GitOps pot detectar un commit abans que GitHub Actions acabi de publicar la imatge corresponent. Comprova que el workflow «Build and publish container» ha acabat correctament abans de forçar un redeploy amb «re-pull image»; si el redeploy s’ha avançat, torna’l a executar quan la publicació sigui verda. Amb tags immutables, actualitza `IMAGE_TAG` després que el tag s’hagi publicat.

## Configuració

| Variable | Per defecte | Ús |
|---|---|---|
| `CAMERA_RTSP_URL` | `rtsp://10.85.3.237:554/stream1` | URI de vídeo de la Tapo C210 |
| `CAMERA_USERNAME`, `CAMERA_PASSWORD` | buit | Credencials RTSP opcionals |
| `SHELLY_URL` | `http://10.85.3.202/rpc/Shelly.GetStatus` | RPC JSON |
| `SHELLY_USERNAME`, `SHELLY_PASSWORD` | buit | HTTP Digest opcional |
| `SHELLY_HEATER_OUTPUT_ID` | `0` | Sortida confirmada per la manta; altres valors rebutjats |
| `SHELLY_REAL_CONTROL_ENABLED` | `false` | Habilitació explícita del codi d’accionament |
| `SHELLY_HEATER_WIRING_VERIFIED` | `false` | Atesta que s’ha revisat relé/contactor i cablejat |
| `SHELLY_THERMAL_CUTOFF_VERIFIED` | `false` | Atesta tall tèrmic físic independent |
| `SHELLY_RESTART_OFF_VERIFIED` | `false` | Atesta estat OFF segur després d’un reinici del Shelly |
| `SHELLY_WATCHDOG_VERIFIED` | `false` | Atesta que s’ha comprovat el retorn local a OFF del Shelly |
| `SHELLY_OUTPUT_WATCHDOG_SECONDS` | `15` | Retorn local a OFF si no es renova (10–60 s) |
| `TEMPERATURE_KEY`, `HUMIDITY_KEY` | `temperature:100.tC`, `humidity:100.rh` | Ruta als valors del JSON Shelly |
| `SENSOR_INTERVAL_SECONDS` | `30` | Període de lectura |
| `PHOTO_INTERVAL_SECONDS` | `120` | Període de captura |
| `AUTH_USERNAME`, `AUTH_PASSWORD` | obligatori | Protecció del dashboard |
| `APP_SECRET_KEY` | obligatori | Signatura de sessió, mínim 32 caràcters |
| `READONLY_API_TOKEN` | buit | Token Bearer independent de només lectura; buit desactiva les rutes de consulta `/api/v1` |
| `FERMENTATION_WRITE_API_TOKEN` | buit | Credencial separada per a notes, mesures i cicle de fermentació via MCP |
| `THERMAL_SIMULATION_API_TOKEN` | buit | Credencial separada per consultar i simular ordres tèrmiques; no acciona el Shelly |
| `MCP_INGRESS_TOKEN` | buit | Bearer token separat per entrar al pont MCP local |
| `SESSION_COOKIE_SECURE` | `false` | Activa-ho darrere d’HTTPS |
| `CONTAINER_PLATFORM` | `linux/arm64` | Plataforma d’imatge; Pi 4 per defecte, usa `linux/amd64` en un host Intel/AMD |
| `WEBPUSH_VAPID_PUBLIC_KEY`, `WEBPUSH_VAPID_PRIVATE_KEY`, `WEBPUSH_SUBJECT` | buit | Claus de Web Push opcionals; guarda la privada només a Portainer |

## Sessions, esdeveniments, exportació i API

- `GET /healthz`: estat del procés, sense autenticació, per healthcheck Docker.
- `GET /api/state`, `/api/readings?hours=24`, `/api/photos?limit=48`: requereixen sessió autenticada.
- `GET /photos/<fitxer>` també requereix sessió.
- El bloc «Sessions i anotacions» permet iniciar/finalitzar una fermentació i registrar refrescos (massa mare, farina, aigua i farina), pH, temperatura de massa, entrada/sortida de nevera, consignes, observacions i incidències. Les captures noves s'associen a la sessió activa; les històriques no s'alteren.
- Les rutes de `/api/sessions` són una compatibilitat anterior que infereix finestres a partir de buits de dades. Per a fermentacions reals usa `/api/v1/fermentations`.
- `GET /api/v1/status`, `/readings`, `/photos`, `/photos/{id}`, `/photos/{id}/image`, `/events`, `/fermentations`, `/fermentations/{id}`, `/fermentations/{id}/export` i `/export` són de només lectura i requereixen `Authorization: Bearer <READONLY_API_TOKEN>`. Les rutes `/readings`, `/photos` i `/events` accepten `start`, `end` (ISO 8601 amb zona horària), `limit`, `offset`; lectures/fotos/esdeveniments també accepten `fermentation_id`. L'exportació requereix inici i final i retorna CSV, metadades i JPEG originals. L'API limita a 120 peticions/minut per IP.
- L'especificació està a [openapi.yaml](openapi.yaml). `/api/v1/export?start=2026-10-16T20:00:00%2B02:00&end=2026-10-17T09:00:00%2B02:00` permet baixar un interval concret amb el token configurat.
- Les lectures anteriors a una sessió explícita resten sense sessió associada; no s'assignen retrospectivament per preservar els fets registrats.
- Per analitzar ara les dades des de qualsevol conversa, adjunta el ZIP exportat. ChatGPT no pot consultar una API REST privada només perquè existeixi. Per a consulta directa cal un adaptador MCP de només lectura i un Secure MCP Tunnel cap a aquesta xarxa privada, configurats dins d'un espai/compte ChatGPT compatible. El túnel necessita credencials de plataforma i manté una connexió sortint cap a OpenAI; no s'ha iniciat ni configurat en aquest canvi. No cal obrir ports del router ni exposar la càmera o SQLite.
- El perfil optatiu `mcp` executa `app.mcp_server` com a pont MCP Streamable HTTP (SDK Python MCP 2.x). Només publica `127.0.0.1:8765` al host i parla amb l'API interna autenticada; no llegeix SQLite, no accedeix directament a la càmera o al Shelly i no és accessible des de la LAN. Activa'l només després de configurar quatre tokens aleatoris, independents i de 32 caràcters o més: ingress (`MCP_INGRESS_TOKEN`), lectura (`READONLY_API_TOKEN`), escriptura (`FERMENTATION_WRITE_API_TOKEN`) i simulació (`THERMAL_SIMULATION_API_TOKEN`). Les operacions de fermentació demanen `confirmed=true`; la simulació no persisteix ordres ni contacta amb el Shelly. Per executar-lo: `docker compose --profile mcp up -d mcp-bridge`.
- El pont no instal·la ni inicia el Secure MCP Tunnel. Cal configurar al dispositiu/túnel admès un túnel cap a `http://127.0.0.1:8765/mcp` i configurar-hi `MCP_INGRESS_TOKEN` com a Bearer; ChatGPT admet selecció d'un Secure MCP Tunnel a la pantalla de connexió d'un servidor personalitzat, subjecte al pla i permisos del compte. Mantén el túnel sortint, sense publicar aquest port a la LAN/Internet ni obrir ports del router. La disponibilitat exacta de l'opció s'ha de confirmar al compte ChatGPT abans de producció.
- El token de lectura només pot consultar. El d'escriptura només pot iniciar/finalitzar fermentacions i afegir notes o mesures (pH/temperatura de massa); no modifica períodes ni fotos. La credencial tèrmica només pot llegir l'estat i simular. No hi ha cap eina MCP que accioni l'escalfador. La creació repetida d'una fermentació no és idempotent perquè no s'afegeix cap esquema/taula d'idempotència; si ja hi ha una fermentació activa, el servidor rebutja la segona petició. Finalitzar una fermentació existent és repetible sense crear un segon esdeveniment final.
- Detall de l'arquitectura, les eines i els límits: [docs/mcp.md](docs/mcp.md).
- El volum `panettone_lab_data` conté `panettone.db` i `photos/`.

Les fallades de dispositius es desen com a mostres d’estat amb l’error i no aturen els altres cicles. Els intervals parteixen en iniciar el contenidor i tornen a començar després d’un reinici.

## Fermentadora — estat de seguretat

La lectura real observada és un DHT22 connectat al Shelly Plus UNI (firmware 1.2.2). Hi ha dues sortides, però la inspecció de programari no identifica quina està connectada al circuit de calefacció ni si hi ha un relé/contactor intermedi. Les sortides apareixen sense nom; no hi ha scripts, horaris, webhooks ni temporitzadors automàtics locals configurats. L’estat inicial observat no garanteix un OFF segur després d’un reinici. **No s’ha alterat la configuració del Shelly.**

La pantalla de fermentadora permet canviar consigna, histèresi, mínim entre commutacions, màxim ON, límit d’alarma i horari per a l’experimentació amb la simulació. Les lectures de supervisió del DHT22 es desen al runtime; la gràfica reutilitza les lectures històriques de 30 s existents quan el seguiment està actiu. Les actuacions del simulador i alarmes s’associen a la fermentació activa si n’hi ha una. Això no demostra que les proteccions físiques funcionin ni és un substitut d’un termòstat/fusible tèrmic independent.

Abans de cap activació real cal que una persona competent traçi el cablejat, identifiqui el canal correcte, comprovi l’etapa de potència i la protecció tèrmica, i configuri/provi una desconnexió autònoma local al Shelly si el controlador deixa de comunicar. Després cal fer proves sense càrrega i una activació supervisada explícitament autoritzada. Les sortides són contactes secs de baixa tensió/corrent segons [les especificacions del Shelly Plus UNI](https://www.shelly.com/products/shelly-plus-uni); no s’hi ha de connectar directament una resistència de xarxa.

## Comprovacions

```sh
python -m unittest discover -s tests -v
```

Les comprovacions automatitzades cobreixen exportació ZIP i creixement. L'API web també té proves d'integració quan Flask i requests són instal·lats; la validació d’RTSP/Shelly i l’ajust final de la zona de creixement requereixen la LAN dels dispositius. Abans d'actualitzar la Raspberry, executa les proves completes i fes una còpia de seguretat del volum.
