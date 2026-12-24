# Arquitectura

```
Navegador ── HTTP / WebSocket ── Hub (Node, 127.0.0.1:8420) ── API de Docker
                                  │
      red adminhub-<A>  198.18.0.0/29          red adminhub-<B>  198.18.0.8/29
      ├─ .2 vpn-<A>  (plugin de VPN)           ├─ .2 vpn-<B>
      │    ├─ guacd-<A>  misma red que vpn     │    ├─ guacd-<B>
      │    └─ x11 (uno por consola SSH)        │    └─ x11
      └─ .3 Hub                                └─ .3 Hub
```

## Decisiones

| Decisión | Motivo |
|---|---|
| Un contenedor de VPN por cliente | Cada uno tiene sus rutas: dos clientes pueden usar la misma red a la vez |
| `guacd` comparte la red del contenedor VPN | Llega a los equipos sin publicar puertos ni tocar las rutas del PC |
| Redes 198.18.0.0/15 | Rango reservado para pruebas: no coincide con redes de clientes |
| El estado se lee de Docker | El `HEALTHCHECK` del plugin dice si el túnel está activo; las VPN sobreviven al reinicio del Hub |
| Un único archivo cifrado, sin base de datos | Pocos datos; copia de seguridad trivial y nada legible en disco |
| Consola SSH en un contenedor propio | `guacd` no soporta X11: `ssh -Y` corre sobre una pantalla virtual (Xvnc) que `guacd` muestra por VNC |
| El plugin se construye en la primera conexión | Agregar una VPN es agregar una carpeta |

## Recorridos

**Conectar** (`gateway.connect`): construir la imagen si cambió → cargar módulos del kernel → borrar contenedores anteriores → asegurar la red → crear el contenedor VPN, copiar la configuración e iniciar → iniciar `guacd`. Es asíncrono: la web consulta `/api/status`.

**Abrir un equipo** (`/api/tunnel`): WebSocket con subprotocolo `guacamole` → `guac.ts` hace el saludo con `guacd` agregando las credenciales → reenvía instrucciones completas. Las credenciales nunca llegan al navegador.

**Consola SSH gráfica** (`gateway.openX11`): un contenedor por sesión con Xvnc, openbox, xterm y `ssh -Y`, que escucha solo en el `127.0.0.1` de la red del cliente. Se borra al cerrar la pestaña.

## Código

| Ruta | Contenido |
|---|---|
| `hub/server/index.ts` | Rutas HTTP, sesión, cabeceras y WebSocket |
| `hub/server/vault.ts` | Cifrado y persistencia |
| `hub/server/clients.ts` | Validación del formulario y vista pública sin secretos |
| `hub/server/gateway.ts` | Redes y contenedores de cada cliente |
| `hub/server/drivers.ts` | Lectura y construcción de plugins |
| `hub/server/guac.ts` | Protocolo de `guacd` |
| `hub/server/docs.ts` | Listado y búsqueda de documentos |
| `hub/web/src/` | Interfaz React |
| `drivers/_base`, `drivers/_x11` | Base de los plugins y consola SSH gráfica |
| `lab/` | Clientes simulados y prueba integral |

## Modelo de seguridad

- Solo se atiende a `localhost` y `127.0.0.1` (cabecera `Host`) y al mismo origen. Cookie `HttpOnly` y `SameSite=Strict`.
- Clave derivada con scrypt; datos con AES-256-GCM. La clave vive en memoria: al reiniciar hay que volver a ingresar la contraseña.
- Los secretos se copian al contenedor como archivos y pasan a `tmpfs` al arrancar; no van en variables de entorno.
- El firewall del contenedor VPN rechaza lo que entra desde la red del cliente; solo el Hub llega a `guacd`.
- Los archivos de documentación que podrían ejecutar código en el navegador (HTML, SVG) se descargan.
- `ssh -Y` da al servidor acceso a la pantalla: por eso cada sesión tiene la suya.
