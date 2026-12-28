# Crear un plugin de VPN

Creá una carpeta en `drivers/` (minúsculas, números y guiones). Aparece en el formulario al recargar la web. La imagen se construye en la primera conexión y cada vez que cambia un archivo.

| Archivo | Para qué |
|---|---|
| `driver.json` | Nombre y campos del formulario |
| `Dockerfile` | `FROM adminhub/driver-base`, el programa de la VPN y un `HEALTHCHECK` |
| `connect` | Conecta y queda en primer plano. Si termina, la VPN se considera caída y el Hub la reconecta |
| `status` | Devuelve 0 cuando el túnel está activo; lo usa el `HEALTHCHECK` |

El ejemplo más corto es [`drivers/fortinet`](../drivers/fortinet). Si la VPN usa un archivo de configuración del cliente, mirá [`drivers/openvpn`](../drivers/openvpn): deja pasar solo una lista de opciones, porque esos archivos pueden pedir que se ejecuten comandos. Para algo basado en IPsec, partí de [`drivers/fortinet-ipsec`](../drivers/fortinet-ipsec): usa strongSwan con una interfaz VTI, así `add_routes` funciona igual que en los demás.

## driver.json

| Opción | Significado |
|---|---|
| `name`, `description`, `order` | Cómo y en qué orden aparece |
| `devices` | Dispositivos, por ejemplo `/dev/net/tun` o `/dev/ppp` |
| `modules` | Módulos del kernel que el Hub debe cargar |
| `sysctls` | Parámetros de red del contenedor |
| `fields` | Campos del formulario |

Cada campo admite:

| Opción | Significado |
|---|---|
| `key`, `label` | Identificador y texto |
| `type` | `text`, `password`, `number`, `textarea` (también se puede llenar con un archivo) o `checkbox` |
| `required`, `default`, `placeholder`, `help` | Comportamiento del formulario |
| `secret` | Nunca vuelve al navegador |
| `ask` | Se pide en cada conexión y no se guarda (códigos) |
| `askIf` | Solo se pide si ese otro campo está marcado |
| `advanced` | Va dentro de "Más opciones de VPN" |

## connect

```bash
#!/bin/bash
set -euo pipefail
. /hub/lib.sh
```

| Función | Qué hace |
|---|---|
| `cfg clave [defecto]` | Valor de un campo |
| `die "mensaje"` | Termina con un error que se muestra en la web |
| `resolve servidor` | Dirección IP del servidor |
| `pin_server ip` | Mantiene la ruta al servidor fuera del túnel |
| `add_routes interfaz "redes"` | Agrega rutas; vacío envía todo por la VPN |
| `set_dns "ip dominio"` | Configura el DNS |

- Los archivos temporales con secretos van en `$SECRET` (memoria). Esa carpeta y la configuración se borran cuando `status` da 0: leé antes todo lo que necesites, y no las uses para reconectar.
- Si una VPN activa se cae, el Hub **reinicia** el contenedor: `connect` vuelve a correr con la configuración completa, pero con los archivos que haya dejado en el disco. `/run` y `/etc/resolv.conf` se restablecen solos.
- Si el servidor rechaza la clave, que el error diga "usuario" o "contraseña": así el Hub no insiste y no bloquea al usuario.
- Usá `|| true` en los comandos que pueden fallar sin que importe: `set -e` termina el script.
- No reemplaces `/etc/resolv.conf`: escribilo con `set_dns`, porque lo comparte `guacd`.

## Probarlo

Construí la imagen con `docker build drivers/mi-vpn`, creá un cliente y mirá **Ver registro**. Si podés simular el servidor, agregalo a `lab/`.

IPsec y OpenConnect (Cisco AnyConnect, GlobalProtect, Pulse) tienen cliente libre para Linux y encajan en este esquema.
