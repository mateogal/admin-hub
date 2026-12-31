# Admin Hub

Web local que conecta las VPN de cada cliente, abre RDP/VNC/SSH en el navegador y reúne la documentación. Leé `docs/arquitectura.md` antes de cambiar el servidor y `docs/estado.md` para saber qué está probado y qué falta.

## Requisitos del proyecto

- Web y multiplataforma (Windows y Linux con Docker). Nada que dependa del sistema anfitrión.
- Rápido de usar: entrar a un cliente en 3 clics o menos.
- Varias VPN a la vez sin conflictos. Un tipo nuevo de VPN se agrega solo con una carpeta en `drivers/`.
- Los documentos nunca se descargan ni se copian: se abre el original con el asistente.
- Lo que el usuario configura por cliente se elige en la web, no en `.env`. `docsPath` es la ruta completa; las relativas a `DOCS_DIR` son de versiones anteriores y deben seguir abriendo.
- Las claves guardadas se usan, pero no se pueden recuperar por ningún medio.
- Textos de la interfaz, comentarios y documentación en español rioplatense (vos).

## Comandos

```bash
docker compose up -d --build     # iniciar o actualizar el Hub (http://localhost:8420)
cd hub && npm ci                 # dependencias locales, para verificar tipos
cd hub && npm run check          # tipos
node lab/run.mjs                 # prueba integral; deja el laboratorio en :8421
node lab/actualizar.mjs          # prueba de actualizaciones, en :8422; puede correr junto con la anterior
node lab/instalar.mjs            # prueba de los instaladores; la de Linux arranca en un Debian vacío. No la corras junto con las otras: comparten puertos y consola
node lab/run.mjs clean           # borra el laboratorio
```

Antes de dar por terminado un cambio: `npm run check` y `node lab/run.mjs`. Si toca `updates.ts`, el asistente, el Dockerfile o el compose, también `node lab/actualizar.mjs`. Si toca `instalar.cmd` o `instalar.sh`, `node lab/instalar.mjs`. Si toca la interfaz, probala también en el navegador con el laboratorio.

## Convenciones

- El servidor corre TypeScript directamente en Node 24, sin compilar: solo sintaxis borrable (sin `enum` ni propiedades en el constructor) e importaciones con `.ts`.
- Los errores para el usuario usan `HttpError` con un mensaje claro en español.
- En la web, todo botón que espera algo usa `Action` (`hub/web/src/ui.tsx`): se bloquea y muestra el indicador hasta que termina su promesa.
- Los demás reciben solo las versiones publicadas (etiquetas `vX.Y.Z`), no lo que se sube a `main`. Publicá una solo si te lo piden (`docs/publicar.md`).
- La licencia (`LICENSE`) permite usarlo, no modificarlo ni venderlo. No quites el aviso de copyright de la web (`Credit`) ni agregues código de terceros sin revisar su licencia. El README es para quien lo usa: lo interno va en `docs/`.
- Pocas dependencias. No agregues una para algo que se resuelve en pocas líneas.
- Archivos con fin de línea LF: los scripts corren en Linux.

## Reglas de seguridad

- No leas, muestres ni subas `data/`, `documentos/` ni `.env`: son datos reales de clientes. Para probar, usá el laboratorio.
- Ningún secreto va al asistente ni a los programas externos. Las copias de seguridad sí pasan por el asistente, siempre cifradas. Reenviar uno a otro destino exige la contraseña maestra (`clients.parse` → `sensitive`).
- Ningún secreto va al navegador (`clients.publicView`), a variables de entorno ni a los registros.
- El Hub escucha solo en `127.0.0.1`. No cambies eso ni las verificaciones de `Host` y `Origin`.
- Los datos guardados deben seguir abriéndose: los campos nuevos son opcionales y tienen un valor por defecto.

## Detalles que cuestan tiempo

- PPP (Fortinet y L2TP) necesita `ppp_async`, que Linux no autocarga desde contenedores: va en `modules` de `driver.json`.
- Un `.ovpn` puede pedir que se ejecuten comandos: `drivers/openvpn/connect` deja pasar solo las opciones de `OPCIONES`. OpenVPN corre con `persist-tun` y se recupera solo; `status` da error mientras tanto.
- El kernel de Docker Desktop no tiene interfaces XFRM: para IPsec usá VTI. En IKEv1, strongSwan ofrece solo el primer algoritmo de cada tipo: listá cada combinación por separado.
- `ipsec status` contesta bien unos 30 ms antes de que `charon` esté listo: esperá a que `ipsec statusall` muestre la conexión. Si no, a veces falla el primer intento.
- Si se recorre un pedido con `for await` y algo falla, Node lo destruye y el navegador no recibe el motivo: usá `req.iterator({ destroyOnReturn: false })`.
- El Hub se identifica por el nombre de host de su contenedor. No definas `hostname` ni `container_name` sin revisar `gateway.ts`.
- `asistente/*.ps1` corre en PowerShell 5.1: guardalo en UTF-8 con BOM. Los cambios de protocolo van en los dos asistentes.
- En Windows, el asistente arranca con `conhost.exe --headless`: `-WindowStyle Hidden` no oculta nada si la terminal predeterminada es Windows Terminal.
- `instalar.cmd` es a la vez batch y PowerShell 5.1: va en UTF-8 sin BOM y con fin de línea CRLF. Los dos instaladores tienen que funcionar sueltos, sin el resto del proyecto.
- Docker Hub permite 100 consultas por hora sin cuenta. Si las pruebas dan 429, hay que esperar.
- `guacd` 1.6 corta una consola SSH recién abierta (“Unable to associate shell with PTY”) si le llega un cambio de tamaño mientras la crea. Por eso `Screen` lo manda solo si cambió, y nunca en los primeros 3 segundos. Se repite con demora: `tc qdisc add dev wg0 root netem delay 10ms` en el servidor del laboratorio.
- El navegador frena los relojes de una ventana tapada a uno por minuto. Lo que tenga que seguir a su ritmo usa `every` (`Alerts.tsx`), que corre en un hilo aparte.
- Un canal abierto con `attach` puede recibir basura al principio (el cuerpo del propio pedido): marcá dónde empieza lo válido, como `files.sh`.
- Si se cierra una terminal con `docker exec`, el proceso sigue en el contenedor: lo cierra el asistente.
- Si cambia la etiqueta de `FROM` en `hub/Dockerfile`, cambiá también `NODE_BASE`: con ella se detectan versiones nuevas.
- `lab/run.mjs` corre en grupos simultáneos (`group`), cada uno con su propio cliente: una prueba nueva va en el grupo del cliente que usa y no debe tocar los demás. Los clientes de un grupo se borran con `drop`.
- El laboratorio usa el prefijo `adminhublab` y la red 198.19.0.0/16 para no mezclarse con el Hub real.
- El navegador del PC se conecta solo a los servicios de su fabricante, también por el proxy del cliente: no tomes ese tráfico como uso.
- Los tamaños de letra están en dos lugares: `LETTERS` (`Session.tsx` y `guac.ts`) y `faceSize1` a `7` de `drivers/_x11/Xresources`, que se eligen con F26 a F32.
- Con sesiones abiertas, salir de la página pregunta (`useStay`): antes de recargar o de llamar al asistente, usá `leaveQuietly`.
- En pruebas automáticas de navegador, mové el mouse antes de hacer clic en una sesión remota.
