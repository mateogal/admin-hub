# Arquitectura

```
Navegador ── HTTP / WebSocket ── Hub (Node, 127.0.0.1:8420) ── API de Docker
                                  │
      red adminhub-<A>  198.18.0.0/29          red adminhub-<B>  198.18.0.8/29
      ├─ .2 vpn-<A>  (plugin de VPN)           ├─ .2 vpn-<B>
      │    ├─ guacd-<A>  misma red que vpn     │    ├─ guacd-<B>
      │    └─ consola (una por sesión SSH)     │    └─ consola
      └─ .3 Hub                                └─ .3 Hub

Programa del PC ── 127.0.0.1:8430-8449 ── Hub ── relay :4823 en vpn-<A> ── equipo
Navegador ── adminhub://abrir/<pase> ── asistente ── POST /api/launch/<pase> ── Hub
asistente ── pregunta por trabajos (/api/assistant/next) ── lee carpetas del PC y de la red, guarda copias
```

## Decisiones

| Decisión | Motivo |
|---|---|
| Un contenedor de VPN por cliente | Cada uno tiene sus rutas: dos clientes pueden usar la misma red a la vez |
| `guacd` comparte la red del contenedor VPN | Llega a los equipos sin publicar puertos ni tocar las rutas del PC |
| Redes 198.18.0.0/15 | Rango reservado para pruebas: no coincide con redes de clientes |
| El estado se lee de Docker | El `HEALTHCHECK` del plugin dice si el túnel está activo; las VPN sobreviven al reinicio del Hub |
| Los archivos por SSH van por una conexión propia, no por `guacd` | `guacd` manda bloques de 6 KB de a uno: con 50 ms de demora no pasa de 120 KB/s. Además, si el equipo no admite SFTP, cortaría la terminal |
| Al reconectar se reinician los contenedores, no se rehacen | Conservan los puertos locales, el registro y los archivos de la unidad de RDP |
| La identidad de un servidor SSH se averigua antes de abrir la terminal clásica | `guacd` sabe exigir una clave, pero no informa cuál vio. Por eso `identity.sh` la pide en su mismo orden de preferencia, sin iniciar sesión |
| El bloqueo por inactividad no cierra las sesiones | Cortaría procesos en curso por SSH. La web queda tapada y `guac.ts` descarta el teclado, el mouse y el portapapeles hasta ingresar la contraseña |
| Un único archivo cifrado, sin base de datos | Pocos datos; copia de seguridad trivial y nada legible en disco |
| Consola SSH en un contenedor propio | `guacd` no soporta X11: `ssh -Y` corre sobre una pantalla virtual (Xvnc) que `guacd` muestra por VNC |
| Asistente con enlace `adminhub://` | Un navegador no puede abrir programas ni archivos locales. El asistente es un script por sistema, que solo corre mientras se usa la web |
| Las carpetas las lee el asistente, no el contenedor | Docker no llega a las unidades ni sesiones de red del usuario. Así se elige cualquier carpeta desde la web, sin montajes ni `.env` |
| Navegador por proxy, y no rutas en el PC | Con rutas, dos clientes con la misma red chocarían, y harían falta permisos de administrador. El proxy es por ventana y funciona igual en Windows y Linux |
| El enlace lleva un pase, no datos | Dura 60 segundos y sirve una vez: una web ajena no puede fabricar uno |
| Los documentos nunca se descargan | Se abre siempre el original. La vista rápida usa `no-store` |
| El plugin se construye en la primera conexión | Agregar una VPN es agregar una carpeta |
| Se borran solas las imágenes viejas | Al iniciar y tras cada conexión. Solo las del Hub (`<prefijo>/driver-*`, `<prefijo>/x11` y restos con la etiqueta `adminhub.hash`), nunca las que están en uso |
| La actualización la ejecuta el asistente | El Hub no puede recrear su propio contenedor ni tiene la sesión de Git del usuario |

## Recorridos

**Conectar** (`gateway.connect`): construir la imagen si cambió → cargar módulos del kernel → borrar contenedores anteriores → asegurar la red → crear el contenedor VPN, copiar la configuración e iniciar → iniciar `guacd`. Es asíncrono: la web consulta `/api/status`.

**Reconectar** (`reconnect.ts`): cada 3 segundos mira las VPN que estuvieron activas. Si el programa terminó, avisa a las sesiones web con el código 767 y reintenta: a los 3, 10, 20 y 30 segundos, cada minuto durante media hora y después cada 5. Si sigue vivo pero sin respuesta (WireGuard, OpenVPN), espera un minuto sin cortar nada, porque puede recuperarse solo. Lo que se cortó o conectó a mano deja de vigilarse.

**Abrir un equipo** (`/api/tunnel`): WebSocket con subprotocolo `guacamole` → `guac.ts` hace el saludo con `guacd` agregando las credenciales → reenvía instrucciones completas. Las credenciales nunca llegan al navegador.

**Comprobar equipos** (`gateway.reach`): la ficha abierta lo pide cada 30 segundos y un `docker exec` prueba desde el contenedor VPN. La primera vez abre el puerto y mira por qué interfaz sale; después alcanza con un ping, porque conectarse seguido llena los registros y algunos servidores bloquean a quien no inicia sesión. El puerto se vuelve a probar cada 10 minutos, cada 2 si el equipo no contesta ping, siempre que esté en rojo, y con **Comprobar**.

**Archivos** (`files.ts`): en SSH, un contenedor con `ssh -s sftp` dentro de la red del cliente y un cliente SFTP propio (`sftp.ts`) que pide 64 bloques a la vez. La conexión se reutiliza hasta 10 minutos después del último uso. El contenedor descarta lo que llegue antes de `ADMINHUB-INICIO`, porque Docker a veces le entrega como entrada el cuerpo del pedido que abre el canal. En RDP, `guacd` comparte `/tmp/adminhub-<equipo>` como unidad y el Hub escribe y lee ahí con la API de archivos de Docker; un archivo toma su nombre recién cuando llegó completo. Todo pasa directo, sin guardarse en el Hub.

**Carpetas** (`trees.ts`, `zip.ts`): suben en un solo pedido, con la lista de lo que traen (4 bytes con su largo y un JSON) y después todos los contenidos seguidos. Así hay un solo avance y se revisa todo antes de escribir. Bajan como un `.zip` que se arma mientras se descarga. Por SFTP se leen o escriben hasta 32 archivos chicos a la vez: de a uno, con 50 ms de demora, mil archivos llevarían minutos. Los enlaces a otras carpetas no se siguen, porque pueden formar un círculo.

**Copias** (`backup.ts`): cada minuto, si `vault.json` cambió, se guarda tal cual en `data/copias/<fecha>.json` y, con una carpeta elegida, el asistente la escribe ahí (`guardar`). El nombre lleva un identificador de la instalación. Restaurar guarda antes `antes-de-restaurar.json` y conserva los ajustes de este PC. `/api/restore` funciona sin sesión solo si todavía no hay datos.

**Bloqueo** (`/lock`): la web avisa tras el tiempo sin actividad; el servidor también bloquea si la web deja de preguntar, por ejemplo con el PC suspendido. La sesión queda marcada y al ingresar la contraseña sigue la misma, por eso los WebSocket abiertos se reactivan.

**Comandos** (`commands.ts`): una sola lista en el archivo cifrado; `client` limita uno a su cliente y se borra con él. El servidor quita los caracteres de control. La web los escribe en la sesión tecla por tecla (`Session.tsx`), igual en la terminal clásica y en la gráfica.

**Historial** (`history.ts`): cada conexión avisa con `enter`, `touch` y `leave`. En la web `touch` es una tecla o el mouse; en los puertos locales y el proxy, la primera respuesta del equipo, porque el relevo acepta la conexión aunque esté apagado; en la terminal del PC, el aviso `ENTRO` que `ssh.sh` escribe en el registro del contenedor al conectar (`FIN` al terminar, aunque la ventana siga abierta). Por el proxy pasa además el tráfico propio del navegador, que nunca para: `browse` anota solo lo que es del cliente. Las visitas en curso viven en memoria y se guardan a los segundos de empezar, cada 10 minutos, al terminar y con `SIGTERM`. De ahí salen los últimos equipos del inicio (`recent`) y sus gráficas (`since`): el servidor manda las visitas de los últimos meses y la web hace las cuentas (`Activity.tsx`), porque los días empiezan según la zona horaria del navegador y el contenedor corre en UTC. Los tiempos se prueban con un reloj simulado en `lab/historial.mjs`.

**Notas** (`/notes`): bloc general, en el mismo archivo cifrado que los clientes. Cada guardado indica la versión de la que parte; si otra pestaña guardó antes, responde 409 y la web pregunta cuál queda.

**Instalar** (`instalar.cmd`, `instalar.sh`): funcionan sueltos y se pueden repetir. Si ya hay un Hub en el equipo, siguen con esa copia, porque dos usarían los mismos contenedores. Escriben en `.env` solo si los puertos de siempre están ocupados.

**Editar equipos** (`/devices`): cada equipo se guarda aparte con `clients.parseDevice`, que pasa por las mismas reglas que el cliente completo.

**Consola SSH gráfica** (`gateway.openX11`): un contenedor por sesión con Xvnc, openbox, xterm y `ssh -Y`, que escucha solo en el `127.0.0.1` de la red del cliente. Se borra al cerrar la pestaña.

**Letra de las consolas**: la elige la web, de 0 a 6, y viaja como `font` al abrir la sesión. Con la sesión abierta, la clásica y Telnet la cambian con el argumento `font-size` de guacd; la gráfica, con las teclas F26 a F32, que xterm traduce a sus tamaños.

**Teclado en pantalla completa** (`useFull` en `App.tsx`): mientras el foco está en una sesión abierta, la web le pide al navegador las teclas del sistema (`navigator.keyboard.lock`, en Edge y Chrome). Las suelta al pasar a un panel o a otra pestaña, si la sesión termina y si el Hub se bloquea.

**Programa externo** (`/native`): el Hub abre un puerto local (`tunnels.ts`) y devuelve un pase. El asistente lo canjea y abre el programa. En VNC, el Hub se autentica ante el equipo y ofrece una sesión ya abierta, una sola vez. En SSH, la terminal ejecuta `docker exec` sobre un contenedor de un solo uso; el asistente lo borra cuando se cierra la ventana, porque Docker no avisa.

**Navegador** (`/browser`, `tunnels.openProxy`): el Hub abre un SOCKS5 en un puerto local fijo por cliente y manda cada conexión al relevo del contenedor VPN, que resuelve el nombre con el DNS del cliente. El asistente abre el navegador con ese proxy y un perfil por cliente. Un navegador ya abierto conserva su proxy, por eso el puerto no cambia mientras esté libre.

**Documentos** (`docs.ts`, `assistant.ts`): la web pide un pase de tipo `servicio`; el asistente lo canjea por una clave y queda en espera larga. El Hub le encarga `raices`, `listar`, `recorrer` (búsqueda, se reutiliza un minuto) o `leer`, y él responde de a uno. El contenido pasa directo al navegador. Si no hay asistente, la API responde 424 y la web lo inicia.

**Actualizar** (`updates.ts`): el asistente compara esta copia con la última versión publicada (`version`): la etiqueta `vX.Y.Z` más alta del remoto. Copia esas etiquetas en `refs/versiones` y descarta ahí las que ya no están, sin tocar las locales. Lo que hay en `main` sin publicar no se ofrece, y una copia más nueva que la última versión nunca vuelve atrás: se muestra como `1.2.0+3`. El Hub consulta el registro de Docker y simula `apt-get dist-upgrade` en un contenedor descartable por imagen. Al aplicar: `descargar` (`git merge --ff-only`) → renovar plugins y `guacd` → `instalar` (`docker compose build`, responde y recién ahí `up --wait`). Si falla, el asistente vuelve el código con `git reset --keep` y la imagen con la etiqueta `:anterior`. La web nota el reinicio porque cambia `boot` en `/api/session`, y el resultado vuelve en `HUB_UPDATE`.

**Clave SSH** (`/key`): se genera en memoria, `install-key.sh` la instala con la credencial actual y prueba entrar solo con la nueva. Recién ahí se guarda y se borra la contraseña.

## Código

| Ruta | Contenido |
|---|---|
| `hub/server/index.ts` | Rutas HTTP, sesión, cabeceras y WebSocket |
| `hub/server/vault.ts` | Cifrado y persistencia |
| `hub/server/backup.ts` | Copias de seguridad |
| `hub/server/clients.ts` | Validación del formulario y vista pública sin secretos |
| `hub/server/gateway.ts` | Redes y contenedores de cada cliente |
| `hub/server/reconnect.ts` | Reconexión de las VPN caídas |
| `hub/server/drivers.ts` | Lectura y construcción de plugins |
| `hub/server/guac.ts` | Protocolo de `guacd` |
| `hub/server/commands.ts`, `hub/web/src/Commands.tsx` | Comandos guardados |
| `hub/server/history.ts`, `hub/web/src/History.tsx` | Historial de cada cliente |
| `hub/web/src/Activity.tsx` | Tarjetas y gráficas del inicio |
| `hub/server/files.ts`, `hub/server/sftp.ts` | Archivos por SSH y RDP |
| `hub/server/trees.ts`, `hub/server/zip.ts` | Carpetas enteras por SSH y RDP |
| `hub/server/tunnels.ts` | Puertos locales e inicio de sesión VNC |
| `hub/server/launch.ts` | Pases de un solo uso |
| `hub/server/keys.ts` | Generación de claves SSH |
| `hub/server/docs.ts` | Listado, búsqueda y explorador de carpetas |
| `hub/server/assistant.ts` | Trabajos para el asistente |
| `hub/server/updates.ts` | Detección e instalación de actualizaciones |
| `asistente/` | Asistente de Windows y Linux |
| `hub/web/src/` | Interfaz React |
| `drivers/_base`, `drivers/_x11` | Base de los plugins y consolas SSH |
| `lab/` | Clientes simulados y prueba integral |

## Modelo de seguridad

- Solo se atiende a `localhost` y `127.0.0.1` (cabecera `Host`) y al mismo origen. Cookie `HttpOnly` y `SameSite=Strict`.
- Una web bloqueada por inactividad solo puede leer `/api/pulse`: si cada VPN sigue conectada, sin nombres ni mensajes. La usan los avisos.
- Clave derivada con scrypt; datos con AES-256-GCM. La clave vive en memoria: al reiniciar hay que volver a ingresar la contraseña.
- Los secretos se copian al contenedor como archivos y pasan a `tmpfs` al arrancar; no van en variables de entorno.
- El contenedor VPN borra sus credenciales cuando `status` confirma el túnel.
- Ningún secreto sale por la API. Reenviar uno guardado a otro destino responde 428 hasta recibir la contraseña maestra.
- `POST /api/launch` no usa la sesión: exige el pase y la cabecera `X-AdminHub-Asistente`, que una web ajena no puede enviar.
- El asistente valida todo lo que recibe, no sale de la carpeta de documentos y, en vez de ejecutar un programa, abre su carpeta.
- Las copias son el archivo cifrado: el asistente recibe datos que no puede leer. Solo escribe y borra archivos `adminhub-<id>-<fecha>.json`.
- Para actualizar, el Hub solo elige entre acciones fijas del asistente: no le manda comandos, rutas ni direcciones de repositorio.
- El relevo (`relay.sh`) rechaza 127.0.0.0/8, 169.254.0.0/16 y 198.18.0.0/15 después de resolver el nombre: una página del navegador no puede llegar a `guacd` ni a la red del Hub.
- El firewall del contenedor VPN rechaza lo que entra desde la red del cliente; solo el Hub llega a `guacd`.
- Los archivos de documentación que podrían ejecutar código en el navegador (HTML, SVG) no tienen vista rápida.
- Ninguna sesión SSH envía una clave a un servidor con otra identidad. En la terminal clásica lo exige `guacd` con `host-key`; sin esa clave, el Hub no abre la sesión.
- `ssh -Y` da al servidor acceso a la pantalla: por eso cada sesión tiene la suya.
